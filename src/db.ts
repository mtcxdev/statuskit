export interface Result<T=Record<string,unknown>> { success:boolean; results:T[]; meta?:{changes?:number} }
export interface Statement {
 bind(...values:(string|number|null)[]):Statement;
 first<T=Record<string,unknown>>():Promise<T|null>;
 all<T=Record<string,unknown>>():Promise<Result<T>>;
 run():Promise<Result>;
}
export interface Database { prepare(sql:string):Statement; batch(statements:Statement[]):Promise<Result[]> }
export interface Env { DB:Database; CONSOLE_ORIGIN?:string; CONSOLE_ALIAS_ORIGIN?:string; AUTH_PEPPER?:string; GITHUB_CLIENT_ID?:string; GITHUB_CLIENT_SECRET?:string; REQUIRE_TOTP?:string; TOTP_ENROLLMENT_ENABLED?:string; TOTP_ENCRYPTION_KEY?:string; AUTH_MAIL_FROM?:string; AUTH_MAIL_KEY?:string; AUTH_TOKEN_SECRET?:string; REQUIRE_VERIFIED_EMAIL?:string; SIGNUP_CODE?:string; SIGNUP_ENABLED?:string; SIGNUP_MODE?:string; MONITORING_ENABLED?:string; HTTP_TARGETS?:string; HTTP_REQUEST_PROFILES?:string; RDAP_TARGETS?:string; PROBE_URL?:string; PROBE_TARGETS?:string; PROBE_TOKEN?:string; REGION_PROBES?:string; REGION_RULES?:string; MCP_PROTOCOL?:string; ALERTS_ENABLED?:string; ALERT_DESTINATIONS?:string; STATUS_DOMAINS?:string; STATUS_ORIGIN?:string; STATUS_MAIL_FROM?:string; STATUS_MAIL_KEY?:string; STATUS_TOKEN_SECRET?:string; STATUS_RECEIPTS_ENABLED?:string; STATUS_WEBHOOK_SECRET?:string; PUSH_ENABLED?:string; PUSH_VAPID_JWK?:string; PUSH_SUBJECT?:string }
export const stmt=(db:Database,sql:string,...args:(string|number|null)[])=>db.prepare(sql).bind(...args);
export async function all<T>(db:Database,sql:string,...args:(string|number|null)[]):Promise<T[]>{
 const r=await stmt(db,sql,...args).all<T>();if(!r.success)throw Error('Database operation failed');return r.results;
}
export async function run(db:Database,sql:string,...args:(string|number|null)[]){
 const r=await stmt(db,sql,...args).run();if(!r.success)throw Error('Database operation failed');return r;
}
export async function batch(db:Database,statements:Statement[]){
 const r=await db.batch(statements);if(r.some(x=>!x.success))throw Error('Database batch failed');return r;
}
