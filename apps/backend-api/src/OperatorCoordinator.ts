import { hasValidBrandPixels } from './BrandingPng.js';
import { normalizeCustomerNameV1 } from '@taptime/administration-contract';
import type { Pool } from 'pg';
import { hasVisibleText, validateBranding } from '@taptime/core';
import type { AccessTokenVerifier } from '@taptime/backend-identity';
import { accountInvitationEmailHash, normalizeInvitationEmail, type AccountInvitationContext, type SupabaseAccountInviter } from '@taptime/backend-administration';

export type OperatorAction = 'session' | 'overview' | 'create' | 'status' | 'audit' | 'health' | 'package' | 'work_mode' | 'branding' | 'administrator_resend';
export const OPERATOR_SUN_HEALTH_ACCEPT = 'application/vnd.taptime.operator.v8+json';
export const OPERATOR_ADMIN_SIGN_IN_ACCEPT = 'application/vnd.taptime.operator.v7+json';
export const OPERATOR_USAGE_ACCEPT = 'application/vnd.taptime.operator.v6+json';
export const OPERATOR_BRANDING_ACCEPT = 'application/vnd.taptime.operator.v5+json';
export const OPERATOR_WORK_MODE_ACCEPT = 'application/vnd.taptime.operator.v4+json';
export const OPERATOR_PACKAGE_ACCEPT = 'application/vnd.taptime.operator.v2+json';
export const OPERATOR_NAMED_ADMIN_ACCEPT = 'application/vnd.taptime.operator.v3+json';
type Result = Record<string,unknown> & {status:string};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** A separate capability connection; tenant coordinators and credentials never enter here. */
export class OperatorCoordinator {
  constructor(private readonly pool: Pool, private readonly verifier: AccessTokenVerifier,
    private readonly inviter?: Pick<SupabaseAccountInviter,'issuer'|'invite'|'needsAttention'|'diagnose'> & Partial<Pick<SupabaseAccountInviter,'resend'>>,
    private readonly version: string|null = null) {}

  async execute(token: string,action: OperatorAction,input: unknown, includePackage = false, includeAdministratorName = false, includeWorkMode = false, includeBranding = false, includeMonthlyUsage = false, includeAdminSignIn = false): Promise<Result> {
    const verified = await this.verifier.verify(token);
    if (verified.status !== 'verified') return {status:'unauthorized'};
    const client = await this.pool.connect();
    let committed = false;
    let resendCommand: string | undefined;
    let invitationContext: AccountInvitationContext | undefined;
    let invitationEmail: string | undefined;
    let invitedSubject: string | undefined;
    try {
      const begin = async () => {
        await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
        await client.query("SET LOCAL statement_timeout='8s'; SET LOCAL idle_in_transaction_session_timeout='10s'; SET LOCAL ROLE taptime_platform_operator");
      };
      await begin();
      const query = async (sql: string,args: unknown[] = []): Promise<Result> => {
        const row = (await client.query<{result:Result}>(`SELECT taptime_server.${sql} AS result`,args)).rows[0];
        if (!row || typeof row.result?.status!=='string') throw new Error('Invalid operator result');
        return row.result;
      };
      const session = await query('read_operator_session_v1($1,$2)',[verified.identity.issuer,verified.identity.subject]);
      if (session.status!=='active') return {status:'forbidden'};
      if (verified.aal!=='aal1' && verified.aal!=='aal2') return {status:'unauthorized'};
      if (action!=='session' && verified.aal!=='aal2') return {status:'mfa_required'};
      let result: Result;
      if (action==='session') result={status:verified.aal==='aal2'?'active':'mfa_required',aal:verified.aal};
      else if (!record(input)) return {status:'invalid_request'};
      else if (action==='overview' && keys(input,[])) {
        const version = includeAdminSignIn ? 6 : includeMonthlyUsage ? 5 : includeBranding ? 4 : includeWorkMode ? 3 : includePackage ? 2 : 1;
        result = await query(`read_operator_overview_v${version}()`);
      }
      else if (action==='health' && keys(input,[])) result={...await query('read_operator_health_v1()'),version:this.version};
      else if (action==='audit' && keys(input,['before','limit'],true)) {
        if ((input.before!==undefined && input.before!==null && (typeof input.before!=='string' || !/^[1-9][0-9]{0,17}$/.test(input.before)))
          || (input.limit!==undefined && (!Number.isInteger(input.limit) || Number(input.limit)<1 || Number(input.limit)>100))) return {status:'invalid_request'};
        result=await query(includeBranding ? 'read_platform_audit_v3($1,$2)' : includePackage ? 'read_platform_audit_v2($1,$2)' : 'read_platform_audit_v1($1,$2)',[input.before??null,input.limit??50]);
      } else if (action==='status' && keys(input,['commandId','organizationId','status','reason','rowVersion'])
        && validUuid(input.commandId) && validUuid(input.organizationId) && (input.status==='active'||input.status==='paused')
        && hasVisibleText(input.reason) && input.reason.length<=500
        && Number.isSafeInteger(input.rowVersion) && Number(input.rowVersion)>0) {
        result=await query('operator_set_organization_status_v1($1,$2,$3,$4,$5)',
          [input.commandId,input.organizationId,input.status,input.reason,input.rowVersion]);
      } else if (action==='branding' && keys(input,['commandId','organizationId','branding','reason','rowVersion'])
        && validUuid(input.commandId) && validUuid(input.organizationId) && hasVisibleText(input.reason) && input.reason.length<=500
        && Number.isSafeInteger(input.rowVersion) && Number(input.rowVersion)>0) {
        const checked = input.branding === null ? {branding:null} : validateBranding(input.branding);
        if ('error' in checked) return {status:checked.error};
        if (checked.branding && (!hasValidBrandPixels(checked.branding.light.logo) || !hasValidBrandPixels(checked.branding.dark.logo))) {
          return {status:'branding_png'};
        }
        result = await query('operator_set_organization_branding_v1($1,$2,$3,$4,$5)',
          [input.commandId,input.organizationId,checked.branding,input.reason,input.rowVersion]);
      } else if (action==='work_mode' && keys(input,['commandId','organizationId','enabled','reason','rowVersion'])
        && validUuid(input.commandId) && validUuid(input.organizationId) && typeof input.enabled==='boolean'
        && hasVisibleText(input.reason) && input.reason.length<=500
        && Number.isSafeInteger(input.rowVersion) && Number(input.rowVersion)>0) {
        result=await query('operator_set_organization_work_mode_v1($1,$2,$3,$4,$5)',
          [input.commandId,input.organizationId,input.enabled,input.reason,input.rowVersion]);
      } else if (action==='package' && keys(input,['commandId','organizationId','packageSize','reason','rowVersion'])
        && validUuid(input.commandId) && validUuid(input.organizationId) && packageSize(input.packageSize)
        && hasVisibleText(input.reason) && input.reason.length<=500
        && Number.isSafeInteger(input.rowVersion) && Number(input.rowVersion)>0) {
        result=await query('operator_set_organization_package_v1($1,$2,$3,$4,$5)',
          [input.commandId,input.organizationId,input.packageSize,input.reason,input.rowVersion]);
      } else if (action==='administrator_resend' && keys(input,['commandId','organizationId'])
        && validUuid(input.commandId) && validUuid(input.organizationId)) {
        if (!this.inviter?.resend) return {status:'account_creation_not_configured'};
        // Serialize HTTP retries across the commit that makes the cooldown durable.
        resendCommand = input.commandId;
        await client.query("SELECT pg_advisory_lock(hashtextextended('taptime:resend-delivery:'||$1,0))",[resendCommand]);
        result = await query('operator_reserve_administrator_invitation_resend_v1($1,$2,$3)',
          [resendCommand,input.organizationId,this.inviter.issuer]);
        if (result.status==='reserved') {
          const {subject,operator_id:operatorId} = (await client.query<{subject:string;operator_id:string}>(
            "SELECT current_setting('app.administrator_resend_subject') subject, current_setting('app.operator_id') operator_id")).rows[0]!;
          if (!subject) {
            result = await query('operator_administrator_invitation_resend_result_v1($1,NULL)',[resendCommand]);
            await client.query('COMMIT'); committed=true;
            return result;
          }
          await client.query('COMMIT');
          await begin();
          const authority = await query('read_operator_session_v1($1,$2)',[verified.identity.issuer,verified.identity.subject]);
          if (authority.status!=='active') return {status:'forbidden'};
          let status: string;
          try {
            const delivery = await this.inviter.resend(subject,{correlationId:resendCommand, organizationId:input.organizationId,
              operatorId, deadlineEpochMilliseconds:Date.now()+7_000});
            status = ['succeeded','invitation_already_accepted','invitation_rate_limited','invitation_needs_attention',
              'account_creation_not_configured','invitation_service_unavailable'].includes(delivery.status)
              ? delivery.status : 'invitation_service_unavailable';
          } catch {
            status = 'invitation_needs_attention';
          }
          result = await query('operator_administrator_invitation_resend_result_v1($1,$2)',[resendCommand,status]);
        }
      } else if (action==='create' && keys(input,includeAdministratorName ? ['commandId','name','email','packageSize','administratorName'] : includePackage ? ['commandId','name','email','packageSize'] : ['commandId','name','email'])
        && (!includePackage || packageSize(input.packageSize)) && validUuid(input.commandId)
        && typeof input.name==='string' && input.name.length<=4096) {
        const administratorName = includeAdministratorName && typeof input.administratorName==='string' ? normalizeCustomerNameV1(input.administratorName) : null;
        if (includeAdministratorName && (!administratorName || administratorName.status!=='valid')) return {status:'invalid_request'};
        if (!this.inviter) return {status:'account_creation_not_configured'};
        const email=normalizeInvitationEmail(input.email);
        if (email===null) return {status:'invalid_email'};
        const hash=accountInvitationEmailHash(email);
        const args=[input.commandId,input.name,hash,this.inviter.issuer];
        const create = (subject: string|null, invited: boolean) => includeAdministratorName
          ? query('operator_create_organization_v4($1,$2,$3,$4,$5,$6,$7,$8)',[...args,subject,invited,input.packageSize,administratorName?.status==='valid'?administratorName.canonicalName:null])
          : includePackage
          ? query('operator_create_organization_v3($1,$2,$3,$4,$5,$6,$7)',[...args,subject,invited,input.packageSize])
          : query('operator_create_organization_v2($1,$2,$3,$4,$5,$6)',[...args,subject,invited]);
        result=await create(null,false);
        if (result.status==='prepared') {
          const operatorId=(await client.query<{id:string}>("SELECT current_setting('app.operator_id') id")).rows[0]!.id;
          invitationContext={correlationId:input.commandId,operatorId,deadlineEpochMilliseconds:Date.now()+7_000};
          invitationEmail=email;
          const invitation=await this.inviter.invite(email,invitationContext);
          if (invitation.status!=='invited' && invitation.status!=='existing') {
            if (invitation.status==='invitation_needs_attention') this.inviter.needsAttention(email,invitationContext);
            return {status:invitation.status};
          }
          if (invitation.status==='existing' && !invitation.wasInvited) {
            this.inviter.diagnose(invitationContext,'account_not_invited',invitation.subject);
            return {status:'email_unavailable'};
          }
          if (invitation.status==='invited') invitedSubject=invitation.subject;
          result=await create(invitation.subject,invitation.status==='invited');
          if (result.status==='identity_unavailable') {
            this.inviter.diagnose(invitationContext,'identity_unavailable',invitation.subject);
            return {status:'email_unavailable'};
          }
          if (result.status==='succeeded') result={...result,invitation_status:invitation.status==='existing'?'succeeded_existing_account':'succeeded'};
          if (invitedSubject!==undefined && result.status!=='succeeded') throw new Error('Operator invitation completion rejected');
        }
      } else return {status:'invalid_request'};
      await client.query('COMMIT'); committed=true;
      return result;
    } catch (error) {
      if (invitedSubject!==undefined && invitationContext!==undefined && invitationEmail!==undefined) {
        this.inviter!.needsAttention(invitationEmail,invitationContext,invitedSubject);
        return {status:'invitation_needs_attention'};
      }
      throw error;
    } finally {
      if (!committed) await client.query('ROLLBACK').catch(() => undefined);
      let discard = false;
      if (resendCommand) {
        try {
          await client.query("SELECT pg_advisory_unlock(hashtextextended('taptime:resend-delivery:'||$1,0))",[resendCommand]);
        } catch { discard = true; }
      }
      client.release(discard);
    }
  }
}
function record(value: unknown): value is Record<string,unknown> {return value!==null && typeof value==='object' && !Array.isArray(value);}
function validUuid(value: unknown): value is string {return typeof value==='string' && uuid.test(value);}
function keys(value: Record<string,unknown>,allowed: string[],optional=false): boolean {
  return Object.keys(value).every(k=>allowed.includes(k)) && (optional || Object.keys(value).length===allowed.length);
}

function packageSize(value: unknown): boolean { return value === null || (Number.isSafeInteger(value) && Number(value)>=1 && Number(value)<=2147483647); }
