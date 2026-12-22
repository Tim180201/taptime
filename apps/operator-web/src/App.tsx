import { MonthlyUsageFigures } from '../../../shared/MonthlyUsageFigures';
import { BrandingForm } from './BrandingForm';
import {PageHeader} from '../../admin-web/src/PageHeader';
import {MobileSheet} from '../../admin-web/src/MobileSheet';
import {ThemeSwitch} from '../../admin-web/src/ThemeSwitch';
import { APP_NAME } from '../../../shared/product';
import { BrandMark } from '../../../shared/BrandMark';
import { RequiredForm } from './RequiredForm';
import { hasVisibleText } from '@taptime/core';
import {
  Component,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type FormEvent,
} from "react";
import { BUSINESS_TIME_ZONE } from "@taptime/core";
import { OperatorRuntime, OperatorError, errorText, resendMessage } from "./OperatorRuntime";
import {
  overviewResultV6,
  auditResultV3,
  healthResult,
  resendResult,
  mutationResult,
  type Overview,
  type Audit,
  type Health,
  type Organization,
} from "./contracts";
import "./styles.css";

const date = (value: string | null) =>
  value === null
    ? "Noch kein Nachweis"
    : new Intl.DateTimeFormat("de-DE", {
        timeZone: BUSINESS_TIME_ZONE,
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(value));
const actions: Record<string, string> = {
  administrator_invitation_resend_requested: 'Erneuter Einladungsversand angefordert',
  administrator_invitation_resend_finished: 'Ergebnis des Einladungsversands',
  organization_created: "Betrieb angelegt",
  branding_set: "Marke gespeichert",
  branding_removed: "Marke entfernt",
  work_mode_enabled: "Online / vor Ort eingeschaltet",
  work_mode_disabled: "Online / vor Ort ausgeschaltet",
  organization_package_changed: "Paket geändert",
  organization_paused: "Betrieb pausiert",
  organization_resumed: "Betrieb fortgesetzt",
  operator_granted: "Betreiber freigeschaltet",
  operator_revoked: "Betreiber-Zugang entzogen",
  session: "Sitzung geprüft",
  overview: "Übersicht gelesen",
  health: "Betriebszustand gelesen",
  audit: "Protokoll gelesen",
};
const paths = {
  overview: "/",
  audit: "/protokoll",
  health: "/betriebszustand",
} as const;
type ActionKind = 'status'|'package'|'workMode'|'branding'|'removeBranding'|'resend';
type Page = keyof typeof paths;
function currentPage(): Page {
  return window.location.pathname === paths.audit
    ? "audit"
    : window.location.pathname === paths.health
      ? "health"
      : "overview";
}
function Brand() {
  return (
    <div className="brand">
      <BrandMark size={28} />
      <span className="brand-copy">{APP_NAME}<small>ZEIT. EINFACH. KLAR.</small></span>
    </div>
  );
}
function ErrorBand({ message }: { message: string | undefined }) {
  return message ? (
    <p role="alert" className="error">
      {message}
    </p>
  ) : null;
}
class OperatorErrorBoundary extends Component<{children: ReactNode}, {failed: boolean}> {
  state = {failed: false};
  static getDerivedStateFromError() { return {failed: true}; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <main className="login">
      <section className="card" role="alert">
        <h1>Diese Seite konnte nicht angezeigt werden.</h1>
        <button type="button" onClick={() => window.location.reload()}>Neu laden</button>
      </section>
    </main>;
  }
}

export function App({ runtime }: { runtime: OperatorRuntime }) {
  return <OperatorErrorBoundary><OperatorApp runtime={runtime}/></OperatorErrorBoundary>;
}

function OperatorApp({ runtime }: { runtime: OperatorRuntime }) {
  const state = useSyncExternalStore(runtime.subscribe, runtime.getSnapshot);
  const [email, setEmail] = useState(""),
    [password, setPassword] = useState(""),
    [code, setCode] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    runtime.start();
    return () => runtime.dispose();
  }, [runtime]);
  useEffect(() => {
    if (state.status !== "mfa") setCode("");
    if (state.status === "login") setPassword("");
  }, [state.status]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      if (state.status === "mfa") await runtime.verify(code);
      else await runtime.signIn(email, password);
    } finally {
      setBusy(false);
      setPassword("");
      setCode("");
    }
  }
  if (state.status === "ready") return <Business runtime={runtime} />;
  return (
    <main className="login">
      <section className="card auth">
        <Brand /><ThemeSwitch/>
        <h1>
          {state.status === "mfa" ? "Zweiter Faktor" : "Betreiber-Anmeldung"}
        </h1>
        <p className="muted">
          Ein eigenes Betreiberkonto, getrennt von Ihrem Zugang in einem
          Betrieb. Nach 30 Minuten ohne Aktivität werden Sie abgemeldet.
        </p>
        <ErrorBand
          message={state.status === "checking" ? undefined : state.message}
        />
        {state.status === "checking" ? (
          <p role="status">Sitzung wird geprüft …</p>
        ) : state.status === "blocked" ? (
          <>
            <button onClick={() => void runtime.refresh()}>
              Erneut prüfen
            </button>
            <button onClick={() => void runtime.signOut()}>Abmelden</button>
          </>
        ) : (
          <RequiredForm onSubmit={submit}>
            {state.status === "mfa" ? (
              <>
                {state.factor.qrCode && (
                  <>
                    <p>
                      Scannen Sie den QR-Code in Ihrer Authenticator-App oder
                      geben Sie den Schlüssel von Hand ein.
                    </p>
                    <img
                      className="qr"
                      src={state.factor.qrCode}
                      alt="QR-Code für die Authenticator-App"
                    />
                    <p className="secret">
                      <strong>Schlüssel zur Handeingabe</strong>
                      <br />
                      {state.factor.secret}
                    </p>
                  </>
                )}
                <label>
                  Code aus der Authenticator-App
                  <input
                    autoFocus
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    required
                    value={code}
                    onChange={(event) =>
                      setCode(event.target.value.replace(/\D/g, ""))
                    }
                  />
                </label>
                <button className="primary" disabled={busy}>
                  {busy ? "Wird geprüft …" : "Code bestätigen"}
                </button>
                <button type="button" onClick={() => void runtime.signOut()}>
                  Abmelden
                </button>
              </>
            ) : (
              <>
                <label>
                  E-Mail
                  <input
                    type="email"
                    inputMode="email"
                    autoComplete="username"
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                  />
                </label>
                <label>
                  Passwort
                  <input
                    type="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                </label>
                <button className="primary" disabled={busy}>
                  {busy ? "Wird angemeldet …" : "Anmelden"}
                </button>
              </>
            )}
          </RequiredForm>
        )}
      </section>
    </main>
  );
}
function Business({ runtime }: { runtime: OperatorRuntime }) {
  const [page, setPage] = useState<Page>(currentPage),
    [overview, setOverview] = useState<Overview | null>(null),
    [audit, setAudit] = useState<Audit | null>(null),
    [health, setHealth] = useState<Health | null>(null);
  const [loading, setLoading] = useState(false),
    [error, setError] = useState<string>(),
    [notice, setNotice] = useState("");
  const [actionKind,setActionKind]=useState<ActionKind>('status');
  const [moreOpen,setMoreOpen]=useState(false);
  const [panel, setPanel] = useState<"create" | Organization | null>(null),
    [refresh, setRefresh] = useState(0),
    [before, setBefore] = useState<string | null>(null),
    [search, setSearch] = useState(""),
    [filter, setFilter] = useState("all");
  useEffect(() => {
    const pop = () => {
      setPage(currentPage());
      setBefore(null);
      setPanel(null);
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(undefined);
    const work =
      page === "overview"
        ? runtime.request("overview", {}, overviewResultV6).then((value) => {
            if (live) setOverview(value);
          })
        : page === "audit"
          ? runtime
              .request("audit", { before, limit: 50 }, auditResultV3)
              .then((value) => {
                if (live) setAudit(value);
              })
          : runtime.request("health", {}, healthResult).then((value) => {
              if (live) setHealth(value);
            });
    void work
      .catch((reason) => {
        if (live) setError(errorText(reason));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [runtime, page, before, refresh]);
  const navigate = (next: Page) => {
    window.history.pushState(null, "", paths[next]);
    setPage(next);
    setBefore(null);
    setPanel(null);
    setNotice("");
  };
  const rows = overview?.organizations.filter(
    (row) =>
      (filter === "all" || row.status === filter) &&
      row.name
        .toLocaleLowerCase("de-DE")
        .includes(search.toLocaleLowerCase("de-DE")),
  );
  const title=page==='overview'?'Übersicht':page==='audit'?'Protokoll':'Betriebszustand';
  const navigation=<nav aria-label="Betreiber-Bereich">{([['overview','Übersicht'],['audit','Protokoll'],['health','Betriebszustand']] as const).map(([key,label])=><a key={key} href={paths[key]} aria-current={page===key?'page':undefined} onClick={event=>{if(event.button===0&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey){event.preventDefault();navigate(key);setMoreOpen(false);}}}>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true"><path d={key==='overview'?'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z':key==='audit'?'M5 3h14v18H5z M8 7h8M8 11h8M8 15h5':'M3 12h4l3-8 4 16 3-8h4'}/></svg>{label}</a>)}</nav>;
  const account=<div className="operator-account"><span className="operator-account-label">Betreiber</span><ThemeSwitch/><button className="text-button" onClick={()=>void runtime.signOut()}>Abmelden</button></div>;
  return (
    <>
      <div className="app operator-shell" inert={panel !== null}>
        <div className="operator-band"><Brand/><span>Betreiber</span><button className="text-button" onClick={()=>void runtime.signOut()}>Abmelden</button></div>
        <div className="operator-mobile-top"><Brand/><span>Betreiber</span></div>
        <aside className="operator-sidebar"><Brand/><h2>Verwaltung</h2>{navigation}{account}</aside>
        <div className="operator-mobile-navigation">{navigation}<button aria-label="Mehr" aria-expanded={moreOpen} onClick={()=>setMoreOpen(true)}>•••<span>Mehr</span></button></div>
        <main>
          <div className="operator-page-head"><PageHeader organization="Betreiber" title={title}
            subtitle={page==='overview'?'Über jeden Betrieb: Status, Zahlen und letzte Aktivität. Keine Namen oder Arbeitszeiten der Mitarbeiter.':page==='audit'?'Die protokollierten Aktionen im Betreiber-Bereich.':'Ausgelieferter Stand und Sicherung.'}
            actions={page==='overview'?<button className="primary" onClick={()=>{setActionKind('status');setPanel('create');}}>Betrieb anlegen</button>:null}
            onRefresh={()=>setRefresh(value=>value+1)}/></div>
          <ErrorBand message={error} />
          {notice && (
            <p role="status" className="success">
              {notice}
            </p>
          )}
          {loading ? (
            <p role="status">Wird geladen …</p>
          ) : error ? null : page === "overview" && overview ? (
            <>
              <div className="tiles">
                {[
                  ["Betriebe", overview.totals.organizations],
                  ["Mitarbeiter gesamt", overview.totals.employees],
                  ["Jetzt aktiv", overview.totals.active_now],
                  ["Taps heute", overview.totals.taps_today],
                ].map(([label, value]) => (
                  <section className="card tile" key={label}>
                    <h2>{label}</h2>
                    <p>{value}</p>
                  </section>
                ))}
              </div>
              <section className="card">
                <div className="section-head">
                  <h2>Betriebe</h2>

                </div>
                <div className="filters">
                  <label>
                    <span className="sr-only">Betrieb suchen</span>
                    <input aria-label="Suchen" placeholder="Name eingeben"
                      type="search"
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                    />
                  </label>
                  <label>
                    Status
                    <select
                      value={filter}
                      onChange={(event) => setFilter(event.target.value)}
                    >
                      <option value="all">Alle</option>
                      <option value="active">Aktiv</option>
                      <option value="paused">Pausiert</option>
                    </select>
                  </label>
                </div>
                {overview.organizations.length === 0 ? (
                  <p>Noch keine Betriebe. Legen Sie den ersten Betrieb an.</p>
                ) : rows?.length === 0 ? (
                  <p>
                    Keine Betriebe für diese Auswahl.{" "}
                    <button
                      onClick={() => {
                        setSearch("");
                        setFilter("all");
                      }}
                    >
                      Filter zurücksetzen
                    </button>
                  </p>
                ) : (
                  <div
                    className="tablewrap"
                    tabIndex={0}
                    role="region"
                    aria-label="Betriebe"
                  >
                    <table>
                      <thead>
                        <tr>
                          {[
                            "Betrieb",
                            "Status",
                            "Paket und Zugänge",
                            "Mitarbeiter",
                            "Administratoren",
                            "Erster Admin",
                            "Standortleitungen",
                            "Jetzt aktiv",
                            "Letzter Tap",
                            "Karten",
                            "Zuordnungen",
                            "Einladungen",
                            "Angelegt",
                            "Aktion",
                          ].map((label) => (
                            <th key={label} scope="col">
                              {label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {rows?.map((row) => (
                          <tr key={row.organization_id}>
                            <th scope="row">{row.name}</th>
                            <td data-label="Status">
                              <span className={`badge ${row.status}`}>
                                {row.status === "active" ? "Aktiv" : "Pausiert"}
                              </span>
                            </td>
                            <td className="package-cell" data-label="Paket und Zugänge">{row.package_usage && <div className="package-counts">
                              <strong>{row.package_usage.active_access_count} Zugänge, {row.package_usage.package_size === null ? 'kein Paket' : `Paket ${row.package_usage.package_size}`}</strong>
                              <span>Höchstwert {row.package_usage.current_month}: {row.package_usage.current_month_peak}</span>
                              <span>Höchstwert {row.package_usage.previous_month}: {row.package_usage.previous_month_peak}</span>
                              {row.monthly_usage && <MonthlyUsageFigures usage={row.monthly_usage} />}
                              {row.package_usage.package_size !== null && row.package_usage.active_access_count > row.package_usage.package_size
                                ? <span className="package-warning">Paket überschritten</span> : null}
                            </div>}</td>
                            <td data-label="Mitarbeiter">{row.employees}</td>
                            <td data-label="Administratoren">{row.administrators}</td>
                            <td data-label="Erster Admin">{row.first_administrator_signed_in ? "angemeldet" : "noch nicht angemeldet"}</td>
                            <td data-label="Standortleitungen">{row.location_managers}</td>
                            <td data-label="Jetzt aktiv">{row.active_now}</td>
                            <td data-label="Letzter Tap">
                              {row.last_tap
                                ? date(row.last_tap)
                                : "Noch kein Tap"}
                            </td>
                            <td data-label="Karten">{row.tags}</td>
                            <td data-label="Zuordnungen">{row.active_assignments}</td>
                            <td data-label="Einladungen">{row.open_invitations}</td>
                            <td data-label="Angelegt">{date(row.created_at)}</td>
                            <td data-label="Aktion">
                              {row.first_administrator_signed_in === false && <button onClick={()=>{setActionKind('resend');setPanel(row);}}>Einladung erneut senden</button>}
                              <span>{row.branding_set ? 'Marke gesetzt' : 'Keine Marke'}</span>
                              <button onClick={()=>{setActionKind('branding');setPanel(row);}}>Marke ändern</button>
                              {row.branding_set && <button onClick={()=>{setActionKind('removeBranding');setPanel(row);}}>Marke entfernen</button>}
                              <span>Online / vor Ort {row.work_mode_enabled ? 'ein' : 'aus'}</span>
                              <button onClick={()=>{setActionKind('workMode');setPanel(row);}}>Online / vor Ort ändern</button>
                              <button onClick={()=>{setActionKind('package');setPanel(row);}}>Paket ändern</button>
                              <button onClick={() => {setActionKind('status');setPanel(row);}}>
                                {row.status === "active"
                                  ? "Pausieren"
                                  : "Fortsetzen"}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          ) : page === "audit" && audit ? (
            <section className="card">
              <h2>Protokollierte Aktionen</h2>
              {audit.events.length === 0 ? (
                <p>Keine weiteren Ereignisse.</p>
              ) : (
                <ul className="log">
                  {audit.events.map((event) => (
                    <li key={event.id}>
                      <time dateTime={event.created_at}>
                        {date(event.created_at)}
                      </time>
                      <div>
                        <strong>
                          {actions[event.action] ?? "Betreiber-Aktion"}
                        </strong>
                        <p>
                          {event.actor === "root"
                            ? "Serververwaltung"
                            : "Betreiber"}
                          {event.organization_id
                            ? ` · Betrieb ${event.organization_id}`
                            : ""}
                        </p>
                        {event.reason && (event.action==='administrator_invitation_resend_finished'
                          ? <p>{resendMessage(event.reason)}</p> : <p>Grund: {event.reason}</p>)}
                        {event.branding_change && (['light','dark'] as const).map(theme=><p key={theme} className="branding-audit">
                          {theme==='light'?'Hell':'Dunkel'} · {event.branding_change![theme].accent} · Logo SHA-256 {event.branding_change![theme].sha256}
                        </p>)}
                        {event.action==='organization_package_changed' ? <p>Paket: {event.package_size_before ?? 'kein Paket'} → {event.package_size_after ?? 'kein Paket'}</p>
                          : event.action==='organization_created' && event.package_size_after != null ? <p>Paket: {event.package_size_after}</p> : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <div className="actions">
                {before && (
                  <button onClick={() => setBefore(null)}>
                    Neueste Ereignisse
                  </button>
                )}
                {audit.next_before && (
                  <button onClick={() => setBefore(audit.next_before)}>
                    Ältere Ereignisse
                  </button>
                )}
              </div>
            </section>
          ) : page === "health" && health ? (
            <section className="card">
              <h2>Ausgelieferter Stand und Sicherung</h2>
              <dl>
                <dt>Version</dt>
                <dd>{health.version ?? "Nicht verfügbar"}</dd>
                <dt>SUN-Schlüssel</dt>
                <dd>{health.sun_keys_configured ? "vorhanden" : "fehlen"}</dd>
                <dt>Datenbankgröße</dt>
                <dd>
                  {new Intl.NumberFormat("de-DE", {
                    maximumFractionDigits: 1,
                  }).format(health.database_bytes / 1024 / 1024)}{" "}
                  MiB
                </dd>
                <dt>Letzte Archivierung</dt>
                <dd>{date(health.last_archived_at)}</dd>
                <dt>Letzte geprüfte Basis</dt>
                <dd>{date(health.last_base_at)}</dd>
              </dl>
              <p className="muted">
                Zeitangaben in {BUSINESS_TIME_ZONE}. Die Basiszeit bezeichnet
                die Registrierung der geprüften Sicherung.
              </p>
            </section>
          ) : null}
          <footer className="operator-footer"><span>Deutsche Ortszeit</span>{health?.version?<span>Version {health.version}</span>:null}</footer>
        </main>
      </div>
      {moreOpen?<MobileSheet label="Mehr" onCancel={()=>setMoreOpen(false)}><h2>Mehr</h2>{account}<button onClick={()=>setMoreOpen(false)}>Schließen</button></MobileSheet>:null}
      {panel !== null && (
        <ActionPanel
          runtime={runtime}
          target={panel}
          actionKind={actionKind}
          onClose={() => setPanel(null)}
          onDone={(message) => {
            setNotice(message);
            setPanel(null);
            setRefresh((value) => value + 1);
          }}
        />
      )}
    </>
  );
}
function SidePanel({
  title,
  onClose,
  busy = false,
  children,
}: {
  title: string;
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>("button,input,textarea")?.focus();
    return () => previous?.focus();
  }, []);
  return (
    <div className="overlay">
      <div
        ref={ref}
        className="panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="panel-title"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            if (!busy) onClose();
          }
          if (event.key === "Tab") {
            const focusable = Array.from(
              ref.current?.querySelectorAll<HTMLElement>(
                "button:not(:disabled),input:not(:disabled),textarea:not(:disabled)",
              ) ?? [],
            );
            const first = focusable[0],
              last = focusable.at(-1);
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault();
              last?.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first?.focus();
            }
          }
        }}
      >
        <div className="section-head">
          <h2 id="panel-title">{title}</h2>
          <button disabled={busy} onClick={onClose}>Schließen</button>
        </div>
        {children}
      </div>
    </div>
  );
}
function ActionPanel({
  runtime,
  target,
  actionKind,
  onClose,
  onDone,
}: {
  runtime: OperatorRuntime;
  target: "create" | Organization;
  actionKind: ActionKind;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const packageChange = actionKind === 'package';
  const modeChange = actionKind === 'workMode';
  const [packageSize,setPackageSize]=useState(target !== "create" && target.package_usage?.package_size != null ? String(target.package_usage.package_size) : "");
  const [administratorName,setAdministratorName]=useState('');
  const [name, setName] = useState(""),
    [email, setEmail] = useState(""),
    [reason, setReason] = useState(""),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string>();
  const command = useRef<{ key: string; id: string } | null>(null);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  if (target !== 'create' && actionKind === 'resend') {
    const organizationId = target.organization_id;
    async function resend() {
      if (busy) return;
      command.current ??= {key:organizationId,id:crypto.randomUUID()};
      setBusy(true);
      setError(undefined);
      try {
        const status = await runtime.request('organizations/administrator-invitation/resend',
          {commandId:command.current.id,organizationId},resendResult);
        if (alive.current) onDone(resendMessage(status));
      } catch (failure) {
        if (alive.current) {
          const code = failure instanceof OperatorError ? failure.code : 'unknown';
          // A definite rejection ends this attempt. A lost response can be replayed safely.
          if (code !== 'service_unavailable' && code !== 'invalid_response') command.current = null;
          setError(resendMessage(code));
        }
      } finally {
        if (alive.current) setBusy(false);
      }
    }
    return <SidePanel title={`Einladung erneut senden · ${target.name}`} busy={busy} onClose={onClose}>
      <ErrorBand message={error} />
      <p>Der Link in der Einladung gilt eine Stunde.</p>
      <button className="primary" disabled={busy} onClick={resend}>{busy ? 'Wird verschickt …' : 'Versand bestätigen'}</button>
    </SidePanel>;
  }
  if (target !== 'create' && (actionKind==='branding' || actionKind==='removeBranding')) {
    const remove = actionKind==='removeBranding';
    return <SidePanel title={`${remove ? 'Marke entfernen' : 'Marke ändern'} · ${target.name}`} busy={busy} onClose={onClose}>
      <BrandingForm target={target} remove={remove} runtime={runtime} busy={busy} setBusy={setBusy} onDone={message => { if (alive.current) onDone(message); }}/>
    </SidePanel>;
  }
  const action =
    target === "create"
      ? "Betrieb anlegen"
      : modeChange ? (target.work_mode_enabled ? "Online / vor Ort ausschalten" : "Online / vor Ort einschalten") : packageChange ? "Paket ändern" : target.status === "active"
        ? "Pausieren"
        : "Fortsetzen";
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (target !== "create" && actionKind === "status" && !confirmed) {
      if (!hasVisibleText(reason)) {
        setError("Bitte geben Sie einen Grund ein.");
        return;
      }
      setConfirmed(true);
      return;
    }
    const values =
      target === "create"
        ? { name: name.trim(), administratorName: administratorName.trim(), email: email.trim(), packageSize: packageSize.trim()==='' ? null : Number(packageSize) }
        : modeChange ? {organizationId:target.organization_id,enabled:!target.work_mode_enabled,reason:reason.trim(),rowVersion:target.row_version}
        : packageChange ? {organizationId:target.organization_id,packageSize:packageSize.trim()==='' ? null : Number(packageSize),reason:reason.trim(),rowVersion:target.row_version}
        : {
            organizationId: target.organization_id,
            status: target.status === "active" ? "paused" : "active",
            reason: reason.trim(),
            rowVersion: target.row_version,
          };
    const key = JSON.stringify(values);
    if (command.current?.key !== key)
      command.current = { key, id: crypto.randomUUID() };
    setBusy(true);
    setError(undefined);
    try {
      const result=await runtime.request(
        target === "create" ? "organizations/create" : modeChange ? "organizations/work-mode" : packageChange ? "organizations/package" : "organizations/status",
        { ...values, commandId: command.current.id },
        mutationResult,
      );
      if (alive.current)
        onDone(
          target === "create"
            ? result.invitation_status==='succeeded_existing_account'
              ? 'Das Konto besteht bereits; es wurde keine E-Mail verschickt. Informieren Sie die Person, dass sie ihr Passwort oder „Passwort vergessen“ nutzen kann.'
              : "Betrieb angelegt. Das Administratorkonto ist zugeordnet."
            : modeChange ? "Online / vor Ort geändert." : packageChange ? "Paket geändert." : target.status === "active"
              ? "Betrieb pausiert."
              : "Betrieb fortgesetzt.",
        );
    } catch (error) {
      if (alive.current) setError(errorText(error));
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  return (
    <SidePanel
      title={target === "create" ? action : `${action}: ${target.name}`}
      onClose={onClose}
      busy={busy}
    >
      <ErrorBand message={error} />
      <RequiredForm onSubmit={submit}>
        {target === "create" || packageChange ? <label>Paketgröße: Anzahl Zugänge (optional)
          <input aria-label="Paketgröße: Anzahl Zugänge (optional)" aria-describedby="package-help" type="number" min={1} max={2147483647} step={1} inputMode="numeric" value={packageSize} onChange={event=>setPackageSize(event.target.value)} />
          <span id="package-help" className="muted">Leer lassen für kein Paket. Über dem Paket bleiben alle Zugänge nutzbar.</span>
        </label> : null}
        {target === "create" ? (
          <>
            <p>
              Der erste Administrator richtet danach Mitarbeiter, Arbeitsziele
              und Karten selbst ein. Ein neues Konto erhält eine Einladung; bei
              einem vorhandenen freien Konto erfolgt die Zuordnung ohne neue
              Mail.
            </p>
            <label>
              Name des Betriebs
              <input
                autoComplete="organization"
                required
                maxLength={120}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label>Name des ersten Administrators
              <input required maxLength={120} autoComplete="name" value={administratorName} onChange={event=>setAdministratorName(event.target.value)} />
            </label>
            <label>
              E-Mail des ersten Administrators
              <input
                required
                type="email"
                inputMode="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>
            <button className="primary" disabled={busy}>
              {busy ? "Wird angelegt …" : "Anlegen und einladen"}
            </button>
          </>
        ) : packageChange || modeChange ? <>
          <label>Grund<textarea required maxLength={500} value={reason} onChange={event=>setReason(event.target.value)} /></label>
          <button className="primary" disabled={busy}>{busy ? 'Wird gespeichert …' : action}</button>
        </> : confirmed ? (
          <>
            <p>
              {target.status === "active"
                ? "Der Zugang dieses Betriebs wird pausiert. Die Daten bleiben erhalten."
                : "Der Zugang dieses Betriebs wird wieder freigegeben."}
            </p>
            <p>
              <strong>Grund:</strong> {reason}
            </p>
            <button className="primary" disabled={busy}>
              {busy ? "Wird gespeichert …" : `${action} bestätigen`}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmed(false)}
            >
              Grund bearbeiten
            </button>
          </>
        ) : (
          <>
            <label>
              Grund
              <textarea
                required
                maxLength={500}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
            <button className="primary">Weiter zur Bestätigung</button>
          </>
        )}
      </RequiredForm>
    </SidePanel>
  );
}
