import { BRANDING_MAX_BYTES, parseBrandingResponse, type Branding } from '@taptime/core';
import type { ProductSessionContext } from '../auth/contracts';
import { readBoundedResponseText } from '../transport/AuthenticatedHttpRequestExecutor';

export type BrandOwner = Pick<ProductSessionContext,'organizationId'|'userId'|'membershipId'>;
export interface CachedBranding {
  readonly organizationName: string;
  readonly branding: Branding;
  readonly etag: string | null;
}
export interface BrandingStorage {
  readBranding(owner: BrandOwner): Promise<CachedBranding | null>;
  saveBranding(owner: BrandOwner, value: CachedBranding): Promise<void>;
  clearBranding(): Promise<void>;
}
export interface MobileBrandingCapability {
  getState(): CachedBranding | null;
  subscribe(listener: () => void): () => void;
}

function sameOwner(a: BrandOwner | null, b: BrandOwner | null): boolean {
  return a !== null && b !== null && a.organizationId === b.organizationId
    && a.userId === b.userId && a.membershipId === b.membershipId;
}

export class MobileBranding {
  private readonly endpoint: URL;
  private readonly listeners = new Set<() => void>();
  private binding: {db: BrandingStorage; owner: BrandOwner | null} | null = null;
  private cached: {owner: BrandOwner; value: CachedBranding | null} | null = null;
  private onlineOwner: BrandOwner | null = null;
  private signedOut = false;
  private revision = 0;
  private request = 0;
  private reading = Promise.resolve();

  constructor(baseUrl: string, private readonly send: typeof fetch,
    private readonly afterFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => setTimeout(resolve,0))),
  ) {
    this.endpoint = new URL('v1/branding',baseUrl.endsWith('/') ? baseUrl : baseUrl + '/');
  }

  forOwner(owner: BrandOwner | null): CachedBranding | null {
    return this.cached && sameOwner(this.cached.owner,owner) ? this.cached.value : null;
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private publish() {
    for (const listener of this.listeners) listener();
  }

  openStorage(db: BrandingStorage, owner: BrandOwner | null): Promise<void> {
    if (this.binding?.db === db && sameOwner(this.binding.owner,owner)) return this.reading;
    const binding = this.binding = {db,owner};
    const revision = this.revision;
    this.reading = (async () => {
      if (this.signedOut || this.onlineOwner && !sameOwner(this.onlineOwner,owner)) {
        await db.clearBranding();
      } else if (owner) {
        // A first login or account switch can resolve before its new database is bound.
        if (this.cached && sameOwner(this.cached.owner,owner)) {
          if (this.cached.value) await db.saveBranding(owner,this.cached.value);
          else await db.clearBranding();
        } else {
          const value = await db.readBranding(owner);
          if (value && this.binding === binding && this.revision === revision) {
            this.cached = {owner,value};
            this.publish();
          }
        }
      }
    })().catch(() => {});
    return this.reading;
  }

  closeStorage() {
    this.binding = null;
    this.reading = Promise.resolve();
  }

  async signOut() {
    this.request++;
    this.revision++;
    this.signedOut = true;
    this.onlineOwner = null;
    this.cached = null;
    const removal = this.binding?.db.clearBranding().catch(() => {});
    this.publish();
    await removal;
  }

  async refresh(owner: BrandOwner, accessToken: string, sessionCurrent: () => boolean) {
    const request = ++this.request;
    const current = () => request === this.request && sessionCurrent();
    this.signedOut = false;
    this.onlineOwner = owner;
    const previous = this.cached?.owner ?? this.binding?.owner;
    if (previous && !sameOwner(previous,owner)) {
      this.revision++;
      this.cached = null;
      this.publish();
      await this.binding?.db.clearBranding().catch(() => {});
    }
    // The cache supplies the conditional header. Only this background request waits for it.
    await this.reading;
    if (!current()) return;
    const etag = this.forOwner(owner)?.etag;
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(),10_000);
    try {
      const response = await this.send(this.endpoint.href,{
        method:'GET', credentials:'omit', redirect:'error', cache:'no-store', signal:abort.signal,
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${accessToken}`,
          // Expo's native fetch forwards headers and omits RequestInit.cache.
          'Cache-Control': 'no-store',
          ...(etag ? {'If-None-Match':etag} : {}),
        },
      });
      if (response.status === 304) return; // Retain both the cached variant and its validator.
      if (response.status !== 200 || response.redirected || !current()) return;
      const text = await readBoundedResponseText(response,BRANDING_MAX_BYTES);
      if (text === null) return;
      // Let the signed-in frame paint before decoding and validating both PNGs.
      await this.afterFrame();
      if (!current()) return;
      const result = parseBrandingResponse(JSON.parse(text));
      if (!result || result.organizationId !== owner.organizationId) return;
      const value = result.branding && {
        organizationName:result.organizationName, branding:result.branding, etag:response.headers.get('ETag'),
      };
      this.revision++;
      this.cached = {owner,value};
      const binding = this.binding;
      // Queue the write before notifying observers. A subsequent logout must delete it last.
      const write = binding && sameOwner(binding.owner,owner)
        ? value ? binding.db.saveBranding(owner,value) : binding.db.clearBranding()
        : undefined;
      this.publish();
      await write;
    } catch { /* Branding is optional even on servers predating the read contract. */ }
    finally { clearTimeout(timeout); }
  }
}
