import {themeScript} from './theme.ts';
import {brandSvg,fontAsset} from './brand.ts';
import {designFontAsset} from './design-font.ts';
import {landing,legalPage} from './public-site.ts';
import {testMonitor,previewAllowance} from './monitor-preview.ts';
import {statusReceipt,receiptsReady} from './status-receipts.ts';
import {subscriberDirectory,removeSubscriber} from './subscriber-admin.ts';
import {createManualIncident,advanceManualIncident,managedIncidents} from './manual-incidents.ts';
import {saveMcp} from './mcp-policy.ts';
import {saveDns} from './dns.ts';
import {githubConfig,githubLink,startGithub,githubCallback,readyGithub,finishGithub,unlinkGithub,oauthCookie} from './github-oauth.ts';
import {githubPage} from './ui.ts';
import {factorConfigured,factorEnrollmentEnabled,factorOf,startFactor,enableFactor,disableFactor} from './totp.ts';
import {factorPage} from './ui.ts';
import {identityConfig,requireVerified,verified,requestChallenge,confirmEmail,resetPassword} from './identity.ts';
import {identityPage} from './ui.ts';
import {scheduled} from './scheduler.ts';
import {deviceStatus,subscribeDevice,unsubscribeDevice,pushTick} from './push.ts';
import {manifest,serviceWorker,pushClient,appIcon} from './pwa.ts';
import {auditEvents,pruneAudit} from './audit.ts';
import {setSloAlerts,sloTick,sloDeliveries} from './slo-alerts.ts';
import {advanced,savePlan,saveSlo,saveSlow,sloReport} from './advanced.ts';
import {mcpServer} from './mcp-server.ts';
import {createKey,keys,revokeKey,cleanKeys,developerApi} from './developer-api.ts';
import {apiKeyPage} from './ui.ts';
import {domainMap,mailConfig,subscribe,signupView,resendConfirmation,requestPreferences,tokenAction,preferenceView,savePreferences,subscriptionPolicy,incidentMailPolicy,postUpdate,updates,subscriberStats,mailStats,mailDiagnostics,mailTick,calendar} from './status-communications.ts';
import {subscriptionForm,subscriptionResult,preferencesForm,recoveryForm,signupForm} from './status-ui.ts';
import {pages,components,createPage,editPage,publishPage,addComponent,removeComponent,editComponent,publicPage} from './status.ts';
import {builder,renderStatus,feed,badge,publicCss} from './status-ui.ts';
import {invite,acceptInvite,revokeInvite,changeMember,teamMembers,invites,cleanInvites} from './team.ts';
import {sessions,revokeSessions,changePassword} from './account.ts';
import {rangeOf,filterOf,paginate,projectHours,incidentCount} from './analytics.ts';
import {editMonitor,renameScope} from './manage.ts';
import {assign,members,route,routes,channelPolicy,escalationPlan} from './routing.ts';
import {incidents,incidentAction,timeline,policy,policies,maintenance,windows,cancelMaintenance} from './incidents.ts';
import {alertTick,addChannel,disableChannel,enableChannel,channels,deliveries,destinations} from './alerts.ts';
import {hourly} from './rollups.ts';
import {approved,activate,pause,heartbeat,tick,history,summary,enabled,activationAllowed,GRACE_MS} from './checks.ts';
import {type Env,run,stmt} from './db.ts';
import {configured,signupEnabled,signupMode,authenticate,cookie,session,sameOrigin,random,digest} from './auth.ts';
import {listWorkspaces,listProjects,projectScope,listMonitors,createWorkspace,createProject,createDraft,deleteDraft,draftOf,idValid,nameOf,canEdit,canManage} from './workspaces.ts';
import {authPage,setupPage,dashboard,errorPage,css,script,heartbeatPage,historyPage,invitePage,acceptPage} from './ui.ts';
const headers={'cache-control':'no-store','content-security-policy':"default-src 'none'; style-src 'self'; font-src 'self'; script-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",'x-content-type-options':'nosniff','referrer-policy':'strict-origin','x-frame-options':'DENY'};
const respond=(body:string|null,status=200,type='text/html; charset=utf-8',extra:Record<string,string>={})=>new Response(body,{status,headers:{...headers,'content-type':type,...extra}});
const json=(body:unknown,status=200)=>respond(JSON.stringify(body),status,'application/json; charset=utf-8');
const redirect=(path:string,extra:Record<string,string>={})=>respond(null,303,'text/plain',{'location':path,...extra});
const error=(message:string,status=400)=>respond(errorPage(message),status);
class BadInput extends Error{}
async function input(req:Request):Promise<Record<string,unknown>>{
 const type=(req.headers.get('content-type')??'').split(';')[0].toLowerCase();
 if(!['application/json','application/x-www-form-urlencoded'].includes(type))throw new BadInput('Unsupported content type');
 const reader=req.body?.getReader();if(!reader)throw new BadInput('Missing body');
 const chunks:Uint8Array[]=[];let n=0;
 try{while(true){const r=await reader.read();if(r.done)break;n+=r.value.length;if(n>8192){void reader.cancel().catch(()=>{});throw new BadInput('Request too large')}chunks.push(r.value)}}finally{reader.releaseLock()}
 const bytes=new Uint8Array(n);let i=0;for(const c of chunks){bytes.set(c,i);i+=c.length}
 const text=new TextDecoder().decode(bytes);
 try{
  if(type==='application/json'){const v=JSON.parse(text);if(!v||typeof v!=='object'||Array.isArray(v))throw Error();return v}
  const p=new URLSearchParams(text),out:Record<string,unknown>=Object.create(null);
  for(const [k,v] of p){if(Object.hasOwn(out,k))throw Error();out[k]=v}return out;
 }catch{throw new BadInput('Invalid request')}
}
const pathFor=(page:string,w:string,p:string)=>'/'+page+'?w='+w+'&p='+p;
export async function handle(req:Request,env:Env):Promise<Response>{
 const url=new URL(req.url),method=req.method;
 let path=url.pathname;
 const domains=domainMap(env);
 if(!domains)return respond('Invalid status domain configuration',503,'text/plain; charset=utf-8');
 const mapped=domains[url.hostname.toLowerCase().replace(/\.$/,'')];
 if(env.CONSOLE_ORIGIN){
  let consoleOrigin:string;
  try{const u=new URL(env.CONSOLE_ORIGIN);if(u.protocol!=='https:'||u.origin!==env.CONSOLE_ORIGIN||u.username||u.password)throw Error();consoleOrigin=u.origin}catch{return respond('Invalid console origin configuration',503,'text/plain; charset=utf-8')}
  if(Object.hasOwn(domains,new URL(consoleOrigin).hostname.replace(/\.$/,'')))return respond('Conflicting console and status domain configuration',503,'text/plain; charset=utf-8');
  if(!mapped&&url.origin!==consoleOrigin){
   // A deployment may expose its workers.dev hostname as a redirect only.
   // Never accept credentials or cross-origin mutations on an alias.
   const alias=env.CONSOLE_ALIAS_ORIGIN;
   if(alias&&url.origin===alias&&(method==='GET'||method==='HEAD')){
    try{const u=new URL(alias);if(u.protocol==='https:'&&u.origin===alias&&u.hostname.endsWith('.workers.dev')&&!Object.hasOwn(domains,u.hostname))return respond(null,308,'text/plain',{'location':consoleOrigin+url.pathname+url.search})}catch{}
   }
   return respond('Not found',404,'text/plain; charset=utf-8');
  }
 }
 if(mapped){
  const root='/status/'+mapped;
  if(path==='/')path=root;
  else if(/^\/(status\.json|rss\.xml|atom\.xml|badge\.svg|maintenance\.ics|subscribe|confirm|unsubscribe|preferences|recover-preferences|resend-confirmation)$/.test(path))path=root+path;
  if(!['/assets/status.css','/assets/theme.js','/assets/brand.svg','/assets/montserrat.woff2','/assets/roboto-condensed.woff2'].includes(path)&&path!==root&&!path.startsWith(root+'/'))return respond('Not found',404,'text/plain; charset=utf-8');
 }
 if(method==='GET'&&path==='/assets/brand.svg')return respond(brandSvg,200,'image/svg+xml; charset=utf-8',{'cache-control':'public, max-age=3600'});
 if(method==='GET'&&path==='/assets/roboto-condensed.woff2')return new Response(designFontAsset(),{headers:{...headers,'content-type':'font/woff2','cache-control':'public, max-age=86400'}});
 if(method==='GET'&&path==='/assets/montserrat.woff2')return new Response(fontAsset(),{headers:{...headers,'content-type':'font/woff2','cache-control':'public, max-age=3600'}});
 if(method==='GET'&&path==='/manifest.webmanifest')return respond(manifest,200,'application/manifest+json; charset=utf-8');
 if(method==='GET'&&path==='/sw.js')return respond(serviceWorker,200,'text/javascript; charset=utf-8',{'service-worker-allowed':'/'});
 if(method==='GET'&&path==='/assets/push.js')return respond(pushClient,200,'text/javascript; charset=utf-8');
 if(method==='GET'&&(path==='/assets/icon-192.png'||path==='/assets/icon-512.png'))return new Response(appIcon(path.includes('192')?'192':'512'),{headers:{...headers,'content-type':'image/png'}});
 if(method==='GET'&&path==='/assets/app.css')return respond(css,200,'text/css; charset=utf-8');
 if(method==='GET'&&path==='/assets/app.js')return respond(script,200,'text/javascript; charset=utf-8');
 if(method==='GET'&&path==='/assets/theme.js')return respond(themeScript,200,'text/javascript; charset=utf-8');
 if(method==='GET'&&path==='/assets/status.css')return respond(publicCss,200,'text/css; charset=utf-8');
 if(method==='GET'&&path==='/api/health')return json({ok:true,phase:'monitoring',monitoring:enabled(env)});
 if(method==='GET'&&path==='/api/ready'){
  if(!configured(env)||!env.DB)return json({ok:false},503);
  try{
   // Check binding and expected schema columns without reading or exposing tenant records.
   await stmt(env.DB,"SELECT (SELECT COUNT(*) FROM (SELECT slo_alerts,http_plan,slow_ms,dns_policy,mcp_policy,mcp_observed FROM monitors LIMIT 1))+(SELECT COUNT(*) FROM (SELECT session_hash FROM push_devices LIMIT 1))+(SELECT COUNT(*) FROM (SELECT user_id FROM verified_emails LIMIT 1))+(SELECT COUNT(*) FROM (SELECT generation FROM account_factors LIMIT 1))+(SELECT COUNT(*) FROM (SELECT github_id FROM github_links LIMIT 1))+(SELECT COUNT(*) FROM (SELECT receipt_state,provider_email_id,confirmation_requested_at FROM status_mail LIMIT 1))+(SELECT COUNT(*) FROM (SELECT component_preferences,suppressed_at FROM status_subscribers LIMIT 1)) AS ready").first();
   return json({ok:true});
  }catch{return json({ok:false},503)}
 }
 if(method==='GET'&&path==='/')return respond(landing());
 if(method==='GET'){const legal=legalPage(path);if(legal)return respond(legal);}
 if(!configured(env)||!env.DB)return error('Configure the D1 binding and AUTH_PEPPER first.',503);
 try{
  if(path==='/api/status-mail/receipts')return respond(null,await statusReceipt(req,env),'text/plain; charset=utf-8');
  if(path==='/mcp')return await mcpServer(req,env,input);
  if(path.startsWith('/api/v1/'))return await developerApi(req,env,input);
  if(path.startsWith('/status/')){
   const match=/^\/status\/([a-z0-9-]+)(?:\/(status\.json|rss\.xml|atom\.xml|badge\.svg|maintenance\.ics|subscribe|confirm|unsubscribe|preferences|recover-preferences|resend-confirmation))?$/.exec(path);
   if(!match)return error('Status page not found',404);
   const slug=match[1],action=match[2];
   // GET token links never mutate state; scanners cannot auto-confirm/unsubscribe.
   if(action==='resend-confirmation'){
    if(method==='GET')return respond(recoveryForm(slug,true));
    if(method!=='POST'||!sameOrigin(req))return error('Origin not allowed',403);
    await resendConfirmation(env,slug,(await input(req)).email);
    return respond(subscriptionResult(true,action));
   }
   if(action==='subscribe'){
    if(method==='GET'){
     const view=await signupView(env,slug);return view?respond(signupForm(slug,view)):error('Subscription unavailable',404);
    }
    if(method!=='POST'||!sameOrigin(req))return error('Origin not allowed',403);
    const b=await input(req);await subscribe(env,slug,b.email,Date.now(),b);
    return respond(subscriptionResult(true,'subscribe'));
   }
   if(action==='recover-preferences'){
    if(method==='GET')return respond(recoveryForm(slug));
    if(method!=='POST'||!sameOrigin(req))return error('Origin not allowed',403);
    await requestPreferences(env,slug,(await input(req)).email);
    return respond(subscriptionResult(true,action));
   }
   if(action==='preferences'){
    const privacy={'referrer-policy':'strict-origin'}; // Preserve same-origin form POST Origin without exposing signed URL paths.
    if(method==='GET'){
     const token=url.searchParams.get('token')??'',view=await preferenceView(env,slug,token);
     return view?respond(preferencesForm(slug,token,view),200,'text/html; charset=utf-8',privacy):respond(subscriptionResult(false,action),400,'text/html; charset=utf-8',privacy);
    }
    if(method!=='POST'||!sameOrigin(req))return error('Origin not allowed',403);
    const b=await input(req),ok=await savePreferences(env,slug,b);
    return respond(subscriptionResult(ok,action),ok?200:400,'text/html; charset=utf-8',privacy);
   }
   if(action==='confirm'||action==='unsubscribe'){
    if(method==='GET')return respond(subscriptionForm(slug,action,url.searchParams.get('token')??''));
    if(method!=='POST'||!sameOrigin(req))return error('Origin not allowed',403);
    const b=await input(req),ok=await tokenAction(env,slug,b.token,action);
    return respond(subscriptionResult(ok,action),ok?200:400);
   }
   if(method!=='GET')return error('Not found',404);
   const mode=action==='badge.svg'?'badge':action==='rss.xml'||action==='atom.xml'?'feed':action==='maintenance.ics'?'calendar':'full';
   const data=await publicPage(env,slug,Date.now(),mode);
   if(!data)return error('Status page not found',404);
   if(action==='badge.svg')return respond(badge(data),200,'image/svg+xml; charset=utf-8');
   if(action==='maintenance.ics')return respond(await calendar(slug,data.maintenance),200,'text/calendar; charset=utf-8');
   const news=await updates(env.DB,slug);
   if(action==='status.json')return json({...data,updates:news});
   if(action==='rss.xml'||action==='atom.xml')return respond(feed(data,mailConfig(env)?.origin??url.origin,action==='atom.xml',news),200,action==='atom.xml'?'application/atom+xml; charset=utf-8':'application/rss+xml; charset=utf-8');
   return respond(renderStatus(data,news,!!mailConfig(env)));
  }
  if(method==='POST'&&path==='/api/heartbeat')return await heartbeat(req,env);
  if(method==='POST'&&!sameOrigin(req))return error('Origin not allowed',403);
  if(method==='POST'&&['/auth/login','/auth/register'].includes(path)){
   const signup=path.endsWith('register'),r=await authenticate(req,env,await input(req),signup);
   if('token'in r)return redirect('/overview',{'set-cookie':cookie(r.token)});
   return respond(authPage(signup,signupEnabled(env),r.error,!!identityConfig(env),!!githubConfig(env),signupMode(env)==='restricted'),r.status);
  }
  if(path==='/forgot'||path==='/reset'){
   if(!identityConfig(env))return error('Account email service is unavailable',503);
   if(method==='GET')return respond(identityPage(path==='/forgot'?'forgot':'reset',url.searchParams.get('token')??''));
   if(method!=='POST')return error('Not found',404);
   const b=await input(req);
   if(path==='/forgot'){
    await requestChallenge(req,env,'reset',b.email);
    return respond(identityPage('requested'));
   }
   const ok=await resetPassword(req,env,b);
   return ok?redirect('/login',{'set-cookie':cookie('',0)}):respond(identityPage('reset',typeof b.token==='string'?b.token:'','Reset unavailable, expired or invalid'),400);
  }
  if(path==='/auth/github/start'&&method==='POST'){
   const flow=await startGithub(req,env,'login');
   return flow?redirect(flow.url,{'set-cookie':flow.cookie}):error('GitHub sign-in unavailable',400);
  }
  if(path==='/auth/github/callback'&&method==='GET'){
   return await githubCallback(req,env)?redirect('/auth/github/finish'):error('GitHub sign-in or linking unavailable. Start again.',400);
  }
  if(path==='/auth/github/finish'){
   const flow=await readyGithub(req,env);
   if(!flow)return error('GitHub session expired. Start again.',400);
   if(method==='GET')return respond(githubPage(flow.mode==='link'?'confirm':'login',flow.github_login??''));
   if(method!=='POST')return error('Not found',404);
   const result=await finishGithub(req,env,await input(req),await session(req,env));
   if(!result)return error('GitHub confirmation unavailable or invalid credentials',400);
   const signedIn='token'in result&&typeof result.token==='string';
   const r=redirect(signedIn?'/overview':'/login',{'set-cookie':signedIn?cookie(result.token!):cookie('',0)});
   r.headers.append('set-cookie',oauthCookie('',0));return r;
  }
  const user=await session(req,env);
  if(method==='GET'&&['/','/login','/signup'].includes(path))return user?redirect('/overview'):respond(authPage(path==='/signup',signupEnabled(env),'',!!identityConfig(env),!!githubConfig(env),signupMode(env)==='restricted'));
  if(!user)return path.startsWith('/api/')?json({error:'Unauthorized'},401):redirect('/login');
  if(method==='POST'&&path==='/auth/logout'){
   await run(env.DB,'DELETE FROM sessions WHERE hash=?',user.hash);return redirect('/login',{'set-cookie':cookie('',0)});
  }
  if(path==='/account/verify'||path==='/account/verify/request'){
   if(!identityConfig(env))return error('Account email service is unavailable. Contact your installation operator.',503);
   if(await verified(env,user))return redirect('/overview');
   if(method==='GET'&&path==='/account/verify')return respond(identityPage('verify',url.searchParams.get('token')??'','',user.email));
   if(method!=='POST')return error('Not found',404);
   const b=await input(req);
   if(path==='/account/verify/request'){
    await requestChallenge(req,env,'verify',user.email,user);
    return respond(identityPage('verify','','If a verification message is available, it will be sent shortly. Check your inbox and spam folder.',user.email));
   }
   return await confirmEmail(env,user,b.token)?redirect('/overview'):respond(identityPage('verify','','Verification unavailable, expired or invalid',user.email),400);
  }
  if(requireVerified(env)&&!await verified(env,user))return path.startsWith('/api/')?json({error:'Email verification required'},403):redirect('/account/verify');
  if(path==='/account/totp'||path.startsWith('/account/totp/')){
   if(method==='GET'&&path==='/account/totp'){
    const f=await factorOf(env,user.id);
    return respond(factorPage(f?'enabled':factorEnrollmentEnabled(env)?'start':'unavailable',{required:env.REQUIRE_TOTP==='true'}));
   }
   if(method!=='POST')return error('Not found',404);
   const b=await input(req);
   if(path==='/account/totp/start'){
    const p=await startFactor(req,env,user,b.password);
    return p?respond(factorPage('confirm',p)):error('Two-factor enrollment unavailable or invalid password',400);
   }
   if(path==='/account/totp/enable'){
    const codes=await enableFactor(req,env,user,b.generation,b.factor);
    return codes?respond(factorPage('codes',{codes}),200,'text/html; charset=utf-8',{'set-cookie':cookie('',0)}):error('Enrollment expired or invalid code. Restart enrollment.',400);
   }
   if(path==='/account/totp/disable'){
    if(env.REQUIRE_TOTP==='true')return error('Two-factor authentication is required by this installation.',403);
    return await disableFactor(req,env,user,b)?redirect('/login',{'set-cookie':cookie('',0)}):error('Invalid credentials or factor',400);
   }
   return error('Not found',404);
  }
  if(env.REQUIRE_TOTP==='true'&&!await factorOf(env,user.id))return path.startsWith('/api/')?json({error:'Two-factor enrollment required'},403):redirect('/account/totp');
  if(method==='GET'&&path==='/api/push')return json(await deviceStatus(env,user));
  if(method==='POST'&&path==='/api/push/unsubscribe'){
   await unsubscribeDevice(env,user);return json({ok:true});
  }
  if(path==='/account/github'){
   if(method==='GET'){const link=await githubLink(env,user.id);return respond(githubPage(link?'linked':githubConfig(env)?'start':'unavailable',link?.login??''))}
   return error('Not found',404);
  }
  if(path==='/account/github/link'&&method==='POST'){
   if(await githubLink(env,user.id))return error('Unlink the existing GitHub identity first',409);
   const flow=await startGithub(req,env,'link',user);
   return flow?redirect(flow.url,{'set-cookie':flow.cookie}):error('GitHub linking unavailable',400);
  }
  if(path==='/account/github/unlink'&&method==='POST'){
   return await unlinkGithub(req,env,user,await input(req))?redirect('/login',{'set-cookie':cookie('',0)}):error('Invalid credentials or GitHub link',400);
  }
  if(method==='GET'&&path==='/join')return respond(acceptPage());
  if(method==='POST'&&path==='/join'){
   const body=await input(req),w=await acceptInvite(env.DB,user.id,body.token);
   return w?redirect('/overview?w='+w):error('Invitation invalid, expired or unavailable',409);
  }
  if(method==='POST'&&path==='/account/password'){
   const status=await changePassword(req,env,user,await input(req));
   return status===200?redirect('/login',{'set-cookie':cookie('',0)}):error(status===429?'Too many attempts. Try again later.':'Password change unavailable or invalid',status);
  }
  if(method==='POST'&&path==='/account/sessions'){
   const body=await input(req);
   if(body.mode!=='others'&&body.mode!=='all')return error('Invalid session action');
   await revokeSessions(env,user,body.mode==='all');
   return body.mode==='all'?redirect('/login',{'set-cookie':cookie('',0)}):redirect('/settings');
  }
  if(method==='POST'&&path==='/workspaces'){
   const b=await input(req),name=nameOf(b.name);if(!name)return error('Invalid workspace name');
   const r=await createWorkspace(env.DB,user.id,name);return redirect(pathFor('overview',r.id,r.project));
  }
  const workspaces=await listWorkspaces(env.DB,user.id);
  if(method==='GET'&&path==='/api/workspaces')return json({workspaces});
  if(method==='GET'&&path==='/setup')return respond(setupPage());
  const b=method==='POST'?await input(req):null;
  const w=b?.w??url.searchParams.get('w')??workspaces[0]?.id;
  if(!w&&!workspaces.length&&method==='GET')return redirect('/setup');
  if(!idValid(w))return error('Workspace not found',404);
  const workspace=workspaces.find(x=>x.id===w);if(!workspace)return error('Workspace not found',404);
  const projects=await listProjects(env.DB,user.id,w);
  const p=b?.p??url.searchParams.get('p')??projects[0]?.id;
  if(!idValid(p))return error('Project not found',404);
  const project=await projectScope(env.DB,user.id,w,p);if(!project)return error('Project not found',404);
  if(method==='POST'){
   if(!b)return error('Invalid request');
   if(path==='/api/push/subscribe')return await subscribeDevice(env,user,w,p,b.endpoint)?json({ok:true}):json({error:'Subscription unavailable'},409);
   if(path.startsWith('/incidents/')||path.startsWith('/policies/')||path.startsWith('/maintenance/')||path.startsWith('/alerting/')){
    if(!canEdit(project.role))return error('Forbidden',403);
    const id=b.id,action=path.split('/').at(-1);
    let ok=false,back='incidents';
    if(path==='/policies/save'&&idValid(id))ok=await policy(env.DB,user.id,w,p,id,b);
    else if(path==='/maintenance/create'&&idValid(id))ok=await maintenance(env.DB,user.id,w,p,id,b);
    else if(path==='/maintenance/cancel'&&idValid(id))ok=await cancelMaintenance(env.DB,user.id,w,p,id);
    else if(path==='/incidents/assign'&&idValid(id))ok=await assign(env.DB,user.id,w,p,id,b.assigned_to);
    else if(path.startsWith('/incidents/')&&idValid(id)&&action)ok=await incidentAction(env.DB,user.id,w,p,id,action,b);
    else if(path.startsWith('/alerting/')){
     if(!canManage(project.role))return error('Forbidden',403);
     back='alerting';
     if(action==='routing'&&idValid(id))ok=await route(env.DB,user.id,w,p,id,b);
     else if(action==='escalation-plan'&&idValid(id))ok=await escalationPlan(env.DB,user.id,w,p,id,b);
     else if(action==='policy'&&idValid(id))ok=await channelPolicy(env.DB,user.id,w,p,id,b);
     else if(action==='create')ok=await addChannel(env,user.id,w,p,b);
     else if(action==='disable'&&idValid(id))ok=await disableChannel(env.DB,user.id,w,p,id);
     else if(action==='enable'&&idValid(id))ok=await enableChannel(env.DB,user.id,w,p,id);
    }
    return ok?redirect(pathFor(back,w,p)):error('Action unavailable or invalid',409);
   }
   if(path==='/projects'){
    if(!canManage(project.role))return error('Forbidden',403);
    const name=nameOf(b.name);if(!name)return error('Invalid project name');
    const id=await createProject(env.DB,user.id,w,name);return id?redirect(pathFor('settings',w,id)):error('Forbidden',403);
   }
   if(path==='/monitors/test'){
    if(!canEdit(project.role))return json({error:'Forbidden'},403);
    const draft=draftOf(b);if(!draft)return json({error:'Invalid monitor configuration'},400);
    if(draft.type==='heartbeat')return json({status:'unknown',code:'heartbeat_requires_activation',latency_ms:null});
    if(!activationAllowed(draft,env))return json({error:'Monitoring disabled or target not approved by the operator'},409);
    if(!await previewAllowance(env,user.id))return json({error:'Test limit reached. Try again in a minute.'},429);
    return json(await testMonitor(draft,env));
   }
   if(path==='/monitors'){
    if(!canEdit(project.role))return error('Forbidden',403);
    const draft=draftOf(b);if(!draft)return error('Invalid monitor configuration');
    if(b.mode!==undefined&&!['draft','activate'].includes(String(b.mode)))return error('Invalid creation mode');
    if(b.mode==='activate'){
     if(!activationAllowed(draft,env))return error('Monitor cannot be activated. Check monitoring enablement and operator-approved target.',409);
     const token=draft.type==='heartbeat'?'skh_'+random(32):null;
     const id=await createDraft(env.DB,user.id,w,p,draft,{next:Date.now()+(token?draft.interval*1000+GRACE_MS:0),heartbeatHash:token?await digest(token):null,keyword:''});
     if(!id)return error('Forbidden',403);
     return token?respond(heartbeatPage(token,pathFor('monitors',w,p))):redirect(pathFor('monitors',w,p));
    }
    const id=await createDraft(env.DB,user.id,w,p,draft);return id?redirect(pathFor('monitors',w,p)):error('Forbidden',403);
   }
   if(path==='/monitors/activate'||path==='/monitors/pause'){
    if(!canEdit(project.role))return error('Forbidden',403);
    if(!idValid(b.id))return error('Monitor not found',404);
    if(path==='/monitors/pause')return await pause(env.DB,user.id,w,p,b.id)?redirect(pathFor('monitors',w,p)):error('Monitor cannot be paused',409);
    const existing=b.keyword===undefined?await stmt(env.DB,'SELECT keyword FROM monitors WHERE id=? AND workspace_id=? AND project_id=?',b.id,w,p).first<{keyword:string}>():null;
    const result=await activate(env.DB,env,user.id,w,p,b.id,b.keyword??existing?.keyword??'');
    if(!result)return error('Monitor cannot be activated. Check deployment enablement, supported adapter and approved target.',409);
    return result.token?respond(heartbeatPage(result.token,pathFor('monitors',w,p))):redirect(pathFor('monitors',w,p));
   }
   if(path==='/monitors/slo-alerts'){
    if(!canManage(project.role))return error('Forbidden',403);
    if(!idValid(b.id)||!await setSloAlerts(env.DB,user.id,w,p,b.id,b.enabled))return error('Invalid objective alert configuration',409);
    return redirect(pathFor('checks',w,p)+'&id='+b.id);
   }
   if(path==='/monitors/http-plan'||path==='/monitors/slo'||path==='/monitors/slow'||path==='/monitors/dns'||path==='/monitors/mcp-policy'){
    if(!canEdit(project.role))return error('Forbidden',403);
    if(!idValid(b.id))return error('Monitor not found',404);
    const ok=path==='/monitors/http-plan'?await savePlan(env.DB,env,user.id,w,p,b.id,b.plan,approved):path==='/monitors/mcp-policy'?await saveMcp(env.DB,user.id,w,p,b.id,b.policy):path==='/monitors/dns'?await saveDns(env.DB,user.id,w,p,b.id,b.policy):path==='/monitors/slow'?await saveSlow(env.DB,user.id,w,p,b.id,b.slow_ms):await saveSlo(env.DB,user.id,w,p,b.id,b.target_bps);
    return ok?redirect(pathFor('checks',w,p)+'&id='+b.id):error('Invalid configuration or monitor state',409);
   }
   if(path==='/monitors/edit'){
    if(!canEdit(project.role))return error('Forbidden',403);
    if(!idValid(b.id)||!await editMonitor(env.DB,user.id,w,p,b.id,b))return error('Monitor must be paused or draft; target and type cannot change',409);
    return redirect(pathFor('checks',w,p)+'&id='+b.id);
   }
   if(path.startsWith('/status-pages/')){
    if(!canManage(project.role))return error('Forbidden',403);
    const action=path.slice('/status-pages/'.length),id=b.id;
    let ok=false;
    if(action==='create')ok=await createPage(env.DB,user.id,w,p,b);
    else if(idValid(id)){
     if(action==='subscriptions'&&(b.enabled==='0'||b.enabled==='1'||b.enabled===0||b.enabled===1))ok=await subscriptionPolicy(env,user.id,w,p,id,String(b.enabled)==='1');
     else if(action==='incident-mail'&&(b.enabled==='0'||b.enabled==='1'||b.enabled===0||b.enabled===1))ok=await incidentMailPolicy(env,user.id,w,p,id,String(b.enabled)==='1');
     else if(action==='incident-create')ok=await createManualIncident(env.DB,user.id,w,p,id,b);
     else if(action==='incident-advance')ok=await advanceManualIncident(env.DB,user.id,w,p,id,b);
     else if(action==='subscriber-remove'&&idValid(b.page_id)&&String(b.confirm)==='1'){
      ok=await removeSubscriber(env.DB,user.id,w,p,b.page_id,id);
      if(ok)return redirect(pathFor('status-pages/subscribers',w,p)+'&id='+b.page_id);
     }
     else if(action==='update')ok=await postUpdate(env.DB,user.id,w,p,id,b);
     else if(action==='edit')ok=await editPage(env.DB,user.id,w,p,id,b);
     else if(action==='publish'||action==='unpublish')ok=await publishPage(env.DB,user.id,w,p,id,action==='publish');
     else if(action==='component-add')ok=await addComponent(env.DB,user.id,w,p,b);
     else if(action==='component-edit')ok=await editComponent(env.DB,user.id,w,p,id,b);
     else if(action==='component-remove')ok=await removeComponent(env.DB,user.id,w,p,id);
    }
    return ok?redirect(pathFor('status-pages',w,p)):error('Status page action unavailable or invalid',409);
   }
   if(path.startsWith('/developer/')){
    if(!canManage(project.role))return error('Forbidden',403);
    if(path==='/developer/create'){
     const result=await createKey(env.DB,user.id,w,p,b);
     return result?respond(apiKeyPage(result.token,pathFor('settings',w,p))):error('Invalid API key configuration',400);
    }
    if(path==='/developer/revoke'&&idValid(b.id)&&await revokeKey(env.DB,user.id,w,p,b.id))return redirect(pathFor('settings',w,p));
    return error('Key action unavailable',409);
   }
   if(path.startsWith('/team/')){
    if(!canManage(project.role))return error('Forbidden',403);
    if(path==='/team/invite'){
     const token=await invite(env.DB,user.id,w,b.email,b.role);
     return token?respond(invitePage(token,pathFor('settings',w,p))):error('Invitation unavailable or invalid',409);
    }
    const ok=idValid(b.id)&&(path==='/team/revoke'?await revokeInvite(env.DB,user.id,w,b.id):path==='/team/member'?await changeMember(env.DB,user.id,w,b.id,b.role):false);
    return ok?redirect(pathFor('settings',w,p)):error('Member action unavailable',409);
   }
   if(path==='/settings/rename'){
    if(!canManage(project.role))return error('Forbidden',403);
    return await renameScope(env.DB,user.id,w,p,String(b.kind),b.name)?redirect(pathFor('settings',w,p)):error('Invalid name',400);
   }
   if(path==='/monitors/delete'){
    if(!canEdit(project.role))return error('Forbidden',403);
    if(!idValid(b.id)||!await deleteDraft(env.DB,user.id,w,p,b.id))return error('Draft not found',404);
    return redirect(pathFor('monitors',w,p));
   }
  }
  if(method==='GET'&&['/incidents','/alerting','/api/incidents','/api/incident-events','/api/alerting'].includes(path)){
   const rows=await incidents(env.DB,user.id,w,p);
   if(path==='/api/incidents')return json({items:rows});
   if(path==='/api/incident-events'){const id=url.searchParams.get('id');if(!idValid(id)||!rows.some(x=>x.id===id))return error('Incident not found',404);return json({items:await timeline(env.DB,user.id,w,p,id)});}
   const data=path==='/incidents'?{incidents:rows,policies:await policies(env.DB,user.id,w,p),windows:await windows(env.DB,user.id,w,p),members:await members(env.DB,user.id,w)}:{channels:await channels(env.DB,user.id,w,p),routes:await routes(env.DB,user.id,w,p),deliveries:[...await deliveries(env.DB,user.id,w,p),...await sloDeliveries(env.DB,user.id,w,p)].sort((a,b)=>Number((b as {due_at:number}).due_at)-Number((a as {due_at:number}).due_at)).slice(0,100),destinations:canManage(project.role)?destinations(env,p):[]};
   if(path==='/api/alerting')return json(data);
   const monitors=await listMonitors(env.DB,user.id,w,p);
   return respond(dashboard(path.slice(1),user.email,workspaces,workspace,projects,project,monitors,await summary(env.DB,user.id,w,p),enabled(env),data));
  }
  if(method==='GET'&&path==='/status-pages/subscribers'){
   if(!canManage(project.role))return error('Forbidden',403);
   const data=await subscriberDirectory(env.DB,user.id,w,p,url.searchParams.get('id')??'',url.searchParams);
   if(!data)return error('Subscriber directory unavailable',404);
   return respond(dashboard('subscribers',user.email,workspaces,workspace,projects,project,[],undefined,enabled(env),{directory:data}),200,'text/html; charset=utf-8',{'referrer-policy':'strict-origin'});
  }
  if(method==='GET'&&['/overview','/monitors','/settings','/status-pages','/api/monitors','/api/projects','/api/checks','/checks','/api/hourly','/api/slo'].includes(path)){
   if(path==='/api/projects')return json({projects});
   const monitors=await listMonitors(env.DB,user.id,w,p);
   if(path==='/api/monitors')return json({monitors,monitoring:enabled(env)});
   if(path==='/api/checks'||path==='/checks'||path==='/api/hourly'||path==='/api/slo'){
    const id=url.searchParams.get('id'),m=monitors.find(x=>x.id===id);
    if(!m)return error('Monitor not found',404);
    if(path==='/api/slo')return json({slo:await sloReport(env.DB,user.id,w,p,m.id)});
    if(path==='/api/hourly'){
     const days=Number(url.searchParams.get('days')??'7');
     if(![1,7,30,90].includes(days))return json({error:'Invalid range'},400);
     return json({items:await hourly(env.DB,user.id,w,p,m.id,days),days});
    }
    const rows=await history(env.DB,user.id,w,p,m.id);
    if(path==='/api/checks')return json({items:rows});
    const days=rangeOf(url.searchParams.get('days')),now=Date.now(),hours=await projectHours(env.DB,user.id,w,p,days,now,m.id);
    return respond(dashboard('checks',user.email,workspaces,workspace,projects,project,monitors,undefined,enabled(env),{monitor:m,rows,hours,days,now,advanced:await advanced(env.DB,user.id,w,p,m.id),slo:await sloReport(env.DB,user.id,w,p,m.id,now)}));
   }
   if(!url.searchParams.has('w')||!url.searchParams.has('p')){const params=new URLSearchParams(url.search);params.set('w',w);params.set('p',p);return redirect(path+'?'+params.toString());}
   const days=rangeOf(url.searchParams.get('days')),now=Date.now(),filter=filterOf(url.searchParams);
   const extra=path==='/overview'?{days,now,hours:await projectHours(env.DB,user.id,w,p,days,now),open:await incidentCount(env.DB,user.id,w,p)}:path==='/monitors'?{filter,paging:paginate(monitors,filter)}:path==='/status-pages'?{pages:await pages(env.DB,user.id,w,p),components:await components(env.DB,user.id,w,p),subscriberStats:await subscriberStats(env.DB,user.id,w,p),mailStats:await mailStats(env.DB,user.id,w,p),mailDiagnostics:await mailDiagnostics(env.DB,user.id,w,p),manualIncidents:await managedIncidents(env.DB,user.id,w,p),mailReady:!!mailConfig(env),receiptsReady:receiptsReady(env)}:path==='/settings'?{team:await teamMembers(env.DB,user.id,w),invites:await invites(env.DB,user.id,w),sessions:await sessions(env,user),userId:user.id,apiKeys:await keys(env.DB,user.id,w,p),audit:await auditEvents(env.DB,user.id,w,p),emailVerified:await verified(env,user),identityReady:!!identityConfig(env)}:{};
   return respond(dashboard(path.slice(1),user.email,workspaces,workspace,projects,project,monitors,undefined,enabled(env),extra));
  }
  return error('Not found',404);
 }catch(e){if(e instanceof BadInput)return error(e.message,400);if(e instanceof Error&&/(workspace_limit|project_limit|monitor_limit|channel_limit|invite_limit|membership_limit|status_page_limit|status_component_limit|api_key_limit|push_device_limit)/.test(e.message))return error('Installation resource limit reached',409);return error('Service unavailable',503)}
}
export default {fetch:handle,scheduled};
