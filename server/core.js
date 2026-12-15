// Server-side port of the DeepLook desktop backend (main.js). Same logic, but keys come from Vercel environment variables.
const crypto=require('crypto'),http=require('http');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const H={};
const ipcMain={handle:(n,f)=>{H[n]=f},on(){}};
const net={fetch:(...a)=>fetch(...a)};
const shell={openExternal(){}};
const E=process.env;
let K=null;
function load(){const k={aiprov:E.AI_PROVIDER,aiurl:E.AI_URL,ai:E.AI_KEY,model:E.AI_MODEL,gid:E.GOOGLE_CLIENT_ID,gsec:E.GOOGLE_CLIENT_SECRET,
  twid:E.TWITCH_CLIENT_ID,twsec:E.TWITCH_CLIENT_SECRET,twlogin:E.TWITCH_CHANNEL,kick:E.KICK_CHANNEL,igtok:E.INSTAGRAM_TOKEN,igid:E.INSTAGRAM_ID,
  ttkey:E.TIKTOK_CLIENT_KEY,ttsec:E.TIKTOK_CLIENT_SECRET,tttok:E.TIKTOK_TOKEN};
  if(E.GOOGLE_REFRESH_TOKEN)k.tok={refresh:E.GOOGLE_REFRESH_TOKEN,access:'',exp:0};
  for(const x in k)if(!k[x])delete k[x];return k}
const keys=()=>K||(K=load());
const putKeys=o=>{K=o};
const KEYN=['aiprov','aiurl','ai','model','gid','gsec','twid','twsec','twlogin','kick','igtok','igid','ttkey','ttsec','tttok'],OPEN=['aiprov','aiurl','model','gid','twid','twlogin','kick','igid','ttkey'];
ipcMain.handle('keys:info',()=>{const k=keys();return{youtube:!!k.tok,google:!!k.tok,twitch:!!(k.twid&&k.twsec&&k.twlogin),kick:!!k.kick,instagram:!!k.igtok,tiktok:!!(k.tt||k.tttok),
  has:Object.fromEntries(KEYN.map(x=>[x,!!k[x]])),val:Object.fromEntries(OPEN.map(x=>[x,k[x]||'']))}});

// ---- Google OAuth (desktop loopback flow with PKCE) ----
const SCOPES=['https://www.googleapis.com/auth/calendar.events','https://www.googleapis.com/auth/calendar.readonly','https://www.googleapis.com/auth/youtube.readonly','https://www.googleapis.com/auth/yt-analytics.readonly'].join(' ');
const b64=b=>b.toString('base64url');
async function gToken(body){const k=keys();const r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:k.gid,client_secret:k.gsec,...body})});const j=await r.json();if(!r.ok)throw new Error(j.error_description||j.error);return j}
ipcMain.handle('g:connect',()=>new Promise((res,rej)=>{
  const k=keys();if(!k.gid||!k.gsec)return rej(new Error('Add your Google client ID and secret in Settings first'));
  const ver=b64(crypto.randomBytes(32)),chal=b64(crypto.createHash('sha256').update(ver).digest());let port;
  const srv=http.createServer(async(q,s)=>{const code=new URL(q.url,'http://x').searchParams.get('code');if(!code){s.end('Waiting for Google...');return}
    s.end('Connected. You can close this tab and return to DeepLook.');srv.close();
    try{const t=await gToken({code,code_verifier:ver,grant_type:'authorization_code',redirect_uri:'http://127.0.0.1:'+port});
      putKeys({...keys(),tok:{refresh:t.refresh_token,access:t.access_token,exp:Date.now()+t.expires_in*1000-6e4}});res(true)}catch(e){rej(e)}});
  srv.listen(0,'127.0.0.1',()=>{port=srv.address().port;shell.openExternal('https://accounts.google.com/o/oauth2/v2/auth?'+new URLSearchParams({client_id:k.gid,redirect_uri:'http://127.0.0.1:'+port,response_type:'code',scope:SCOPES,code_challenge:chal,code_challenge_method:'S256',access_type:'offline',prompt:'consent'}))});
  setTimeout(()=>{srv.close();rej(new Error('Sign-in timed out'))},3e5)}));
async function access(){const k=keys();if(!k.tok)throw new Error('Connect Google first (Settings)');if(Date.now()<k.tok.exp)return k.tok.access;
  const t=await gToken({grant_type:'refresh_token',refresh_token:k.tok.refresh});k.tok={refresh:k.tok.refresh,access:t.access_token,exp:Date.now()+t.expires_in*1000-6e4};putKeys(k);return k.tok.access}
async function g(url,opt={}){const r=await fetch(url,{...opt,headers:{Authorization:'Bearer '+await access(),'Content-Type':'application/json'}});const j=await r.json();if(!r.ok)throw new Error(j.error&&j.error.message||'Google request failed');return j}

// ---- Google Calendar ----
const p2=n=>String(n).padStart(2,'0'),cp=encodeURIComponent;
ipcMain.handle('g:calendars',async()=>{let out=[],pt='';
  for(let i=0;i<10;i++){const j=await g('https://www.googleapis.com/calendar/v3/users/me/calendarList?'+new URLSearchParams({maxResults:250,showHidden:true,...(pt?{pageToken:pt}:{})}));out.push(...(j.items||[]));pt=j.nextPageToken;if(!pt)break}
  return out.map(c=>({id:c.id,name:c.summaryOverride||c.summary,color:c.backgroundColor||'#4c8dff',fg:c.foregroundColor||'#ffffff',primary:!!c.primary,role:c.accessRole}))});
// Every calendar is fetched with retries; failures are returned (not hidden) so the app can show why a calendar is empty.
ipcMain.handle('g:events',async(e,a,b,ids)=>{const out=[],errors=[],list=ids&&ids.length?ids:['primary'];let EC={};try{EC=(await g('https://www.googleapis.com/calendar/v3/colors')).event||{}}catch(err){}
  const ecol=x=>x.colorId&&EC[x.colorId]?{color:EC[x.colorId].background,fg:EC[x.colorId].foreground}:{};
  const one=async(cid,ci)=>{let pt='';
    for(let pg=0;pg<12;pg++){let j;
      for(let t=0;;t++){try{j=await g('https://www.googleapis.com/calendar/v3/calendars/'+cp(cid)+'/events?'+new URLSearchParams({timeMin:new Date(a).toISOString(),timeMax:new Date(b).toISOString(),singleEvents:true,orderBy:'startTime',maxResults:2500,...(pt?{pageToken:pt}:{})}));break}
        catch(err){if(t>=3||!/rate|quota|backend|try again|unavailable|internal/i.test(err.message))throw err;await sleep(700*(t+1))}}
      for(const x of j.items||[]){if(x.status=='cancelled'||!x.start)continue;const s=x.start.dateTime;
        if(s){const d=new Date(s),en=x.end&&x.end.dateTime?new Date(x.end.dateTime):new Date(d.getTime()+36e5);
          out.push({id:'G_'+ci+'_'+x.id,cal:cid,title:x.summary||'(no title)',date:`${d.getFullYear()}-${p2(d.getMonth()+1)}-${p2(d.getDate())}`,time:`${p2(d.getHours())}:${p2(d.getMinutes())}`,dur:Math.max(15,Math.round((en-d)/6e4)),...ecol(x)})}
        else{const st=new Date(x.start.date+'T00:00:00Z'),en=x.end&&x.end.date?new Date(x.end.date+'T00:00:00Z'):new Date(st.getTime()+864e5);
          for(let d=new Date(st),n=0;d<en&&n<31;d=new Date(d.getTime()+864e5),n++)out.push({id:'G_'+ci+'_'+x.id+'_'+n,cal:cid,title:x.summary||'(no title)',date:d.toISOString().slice(0,10),time:'',dur:0,...ecol(x)})}}
      pt=j.nextPageToken;if(!pt)break}};
  const q=[...list.entries()];
  await Promise.all([0,1,2].map(async()=>{while(q.length){const[ci,cid]=q.shift();try{await one(cid,ci)}catch(err){errors.push({cal:cid,msg:err.message})}}}));
  return{events:out,errors}});
ipcMain.handle('g:create',async(e,o)=>{const tz=Intl.DateTimeFormat().resolvedOptions().timeZone;let body;
  if(o.time){const st=new Date(o.date+'T'+o.time+':00');body={summary:o.title,start:{dateTime:o.date+'T'+o.time+':00',timeZone:tz},end:{dateTime:new Date(st.getTime()+36e5).toISOString(),timeZone:tz}}}
  else body={summary:o.title,start:{date:o.date},end:{date:new Date(new Date(o.date+'T00:00:00Z').getTime()+864e5).toISOString().slice(0,10)}};
  return g('https://www.googleapis.com/calendar/v3/calendars/'+cp(o.cal||'primary')+'/events',{method:'POST',body:JSON.stringify(body)})});

// ---- Platform sync: YouTube, Twitch, Kick, Instagram, TikTok ----
const SYNC={};
ipcMain.handle('plat:sync',async(e,n)=>{if(!SYNC[n])throw new Error('Unknown platform');const warn=[];const items=await SYNC[n](warn);return{items,warn}});
ipcMain.handle('plat:connect',(e,n)=>{if(n=='tiktok')return ttConnect();throw new Error('Nothing to connect for '+n+'. Save its keys in Settings.')});
async function jget(u,o){const r=await fetch(u,o);const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error((j.error&&(j.error.message||j.error))||j.message||('HTTP '+r.status));return j}
const isoSec=d=>{const m=/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(d||'')||[];return(+m[1]||0)*3600+(+m[2]||0)*60+(+m[3]||0)};
const today=()=>new Date().toISOString().slice(0,10);

// YouTube Analytics API: views, watch time, retention, likes etc. per video.
async function ytReport(warn){const out={};
  try{for(let st=1;st<2000;st+=200){
    const a=await g('https://youtubeanalytics.googleapis.com/v2/reports?'+new URLSearchParams({ids:'channel==MINE',startDate:'2005-04-23',endDate:today(),metrics:'views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,likes,comments,shares,subscribersGained',dimensions:'video',sort:'-views',maxResults:200,startIndex:st}));
    const H=a.columnHeaders.map(c=>c.name);for(const r of a.rows||[]){const o={};H.forEach((h,i)=>o[h]=r[i]);out[o.video]=o}
    if((a.rows||[]).length<200)break}}
  catch(e){warn.push('YouTube Analytics: '+e.message+'. Check that the YouTube Analytics API is enabled in Google Cloud, then press Connect Google again in Settings.')}
  return out}
// Click-through rate is NOT in the Analytics API. Google only offers it through the YouTube Reporting API as daily bulk reports,
// so the app creates a reporting job once and reads the reports it produces (first data arrives in about 48 hours).
async function ytCtr(warn){const out={};
  try{const B='https://youtubereporting.googleapis.com/v1/',jobs=await g(B+'jobs');let job=(jobs.jobs||[]).find(j=>j.reportTypeId=='channel_reach_basic_a1');
    if(!job){await g(B+'jobs',{method:'POST',body:JSON.stringify({reportTypeId:'channel_reach_basic_a1',name:'DeepLook reach'})});warn.push('YouTube CTR: reporting job created. Google fills it in over the next ~48 hours. Press Sync again then. (Enable the YouTube Reporting API in Google Cloud if this failed.)');return out}
    let reps=[],pt='';for(let i=0;i<5;i++){const j=await g(B+'jobs/'+job.id+'/reports?pageSize=100'+(pt?'&pageToken='+pt:''));reps.push(...(j.reports||[]));pt=j.nextPageToken;if(!pt)break}
    reps.sort((a,b)=>String(b.startTime).localeCompare(String(a.startTime)));reps=reps.slice(0,120);
    if(!reps.length){warn.push('YouTube CTR: the reporting job has no reports yet. Try again tomorrow.');return out}
    const tok=await access(),agg={};let ix=0;
    await Promise.all([0,1,2,3].map(async()=>{while(ix<reps.length){const r=reps[ix++];try{const t=await(await fetch(r.downloadUrl,{headers:{Authorization:'Bearer '+tok}})).text(),L=t.trim().split('\n'),H=L[0].split(',');
      const iv=H.indexOf('video_id'),ii=H.indexOf('video_thumbnail_impressions'),ic=H.indexOf('video_thumbnail_impressions_ctr');if(iv<0||ii<0||ic<0)continue;
      for(const ln of L.slice(1)){const c=ln.split(','),n=+c[ii],r2=+c[ic];if(!c[iv]||isNaN(n)||isNaN(r2))continue;const o=agg[c[iv]]=agg[c[iv]]||{n:0,c:0};o.n+=n;o.c+=n*r2}}catch(e){}}}));
    for(const id in agg)if(agg[id].n>0){let v=agg[id].c/agg[id].n;if(v<=1)v*=100;out[id]=+v.toFixed(2)}}
  catch(e){warn.push('YouTube CTR: '+e.message)}
  return out}
SYNC.youtube=async warn=>{
  const ch=await g('https://www.googleapis.com/youtube/v3/channels?part=contentDetails&mine=true');if(!ch.items||!ch.items[0])throw new Error('No YouTube channel found on this Google account');
  const up=ch.items[0].contentDetails.relatedPlaylists.uploads;let ids=[],pt='';
  for(let i=0;i<8;i++){const pl=await g('https://www.googleapis.com/youtube/v3/playlistItems?'+new URLSearchParams({part:'contentDetails',playlistId:up,maxResults:50,...(pt?{pageToken:pt}:{})}));ids.push(...pl.items.map(x=>x.contentDetails.videoId));pt=pl.nextPageToken;if(!pt)break}
  const vs=[];for(let i=0;i<ids.length;i+=50){const r=await g('https://www.googleapis.com/youtube/v3/videos?'+new URLSearchParams({part:'snippet,statistics,contentDetails,liveStreamingDetails',id:ids.slice(i,i+50).join(',')}));vs.push(...r.items)}
  const an=await ytReport(warn),ctr=await ytCtr(warn);
  return vs.map(v=>{const a=an[v.id]||{},live=!!v.liveStreamingDetails,sec=isoSec(v.contentDetails&&v.contentDetails.duration),th=v.snippet.thumbnails||{},t=th.maxres||th.standard||th.high||th.medium||th.default||{},sx=v.statistics||{};
    return{src:'youtube',ext:v.id,title:v.snippet.title,date:((live&&v.liveStreamingDetails.actualStartTime)||v.snippet.publishedAt).slice(0,10),thumb:t.url||'',url:'https://youtu.be/'+v.id,
      type:live?'Stream':(sec&&sec<=180?'Short':'Video'),views:+(a.views!=null?a.views:sx.viewCount||0),likes:a.likes!=null?a.likes:(sx.likeCount!=null?+sx.likeCount:null),comments:a.comments!=null?a.comments:(sx.commentCount!=null?+sx.commentCount:null),shares:a.shares!=null?a.shares:null,
      mins:a.estimatedMinutesWatched!=null?Math.round(a.estimatedMinutesWatched):null,ret:a.averageViewPercentage!=null?Math.round(a.averageViewPercentage)+'%':null,ctr:ctr[v.id]!=null?ctr[v.id]:null}})};

// Twitch: public Helix API with an app token (client ID + secret). Returns past broadcasts, highlights and uploads.
let tw={};
async function twGet(p){const k=keys();if(!k.twid||!k.twsec)throw new Error('Add your Twitch client ID and secret in Settings');
  if(!tw.t||Date.now()>tw.exp){const j=await jget('https://id.twitch.tv/oauth2/token',{method:'POST',body:new URLSearchParams({client_id:k.twid,client_secret:k.twsec,grant_type:'client_credentials'})});tw={t:j.access_token,exp:Date.now()+j.expires_in*1000-6e4}}
  return jget('https://api.twitch.tv/helix/'+p,{headers:{'Client-Id':k.twid,Authorization:'Bearer '+tw.t}})}
SYNC.twitch=async()=>{const k=keys();if(!k.twlogin)throw new Error('Add your Twitch channel name in Settings');
  const u=(await twGet('users?login='+cp(k.twlogin))).data[0];if(!u)throw new Error('Twitch channel "'+k.twlogin+'" not found');
  const out=[];let cur='';
  for(let i=0;i<6;i++){const j=await twGet('videos?user_id='+u.id+'&first=100&type=all'+(cur?'&after='+cur:''));
    for(const v of j.data)out.push({src:'twitch',ext:v.id,title:v.title||'Twitch broadcast',date:v.created_at.slice(0,10),thumb:(v.thumbnail_url||'').replace('%{width}','640').replace('%{height}','360'),url:v.url,type:v.type=='archive'?'Stream':'Video',views:v.view_count});
    cur=j.pagination&&j.pagination.cursor;if(!cur)break}
  return out};

// Kick has no public API for past streams. This tries its website endpoint and reports clearly if Kick blocks it.
SYNC.kick=async()=>{const k=keys();if(!k.kick)throw new Error('Add your Kick channel name in Settings');
  const r=await net.fetch('https://kick.com/api/v2/channels/'+cp(k.kick)+'/videos',{headers:{Accept:'application/json'}}),tx=await r.text();let j;
  try{j=JSON.parse(tx)}catch(e){throw new Error('Kick blocked the request. Kick has no public API for past streams, so add streams by hand with "+ Add".')}
  if(!r.ok)throw new Error('Kick answered '+r.status+'. It has no public API for past streams, so add streams by hand.');
  const L=Array.isArray(j)?j:j.data||j.videos||[];
  return L.map(x=>{const ls=x.livestream||{},u=(x.video&&x.video.uuid)||x.uuid||x.id;return{src:'kick',ext:String(u),title:x.session_title||ls.session_title||'Kick stream',date:String(x.created_at||ls.created_at||x.start_time||'').slice(0,10),
    thumb:(x.thumbnail&&x.thumbnail.src)||(ls.thumbnail&&ls.thumbnail.src)||(typeof x.thumbnail=='string'?x.thumbnail:''),url:'https://kick.com/'+k.kick+'/videos/'+u,type:'Stream',views:x.views!=null?x.views:ls.views}})};

// Instagram: Graph API with a long-lived token from a Business or Creator account.
SYNC.instagram=async warn=>{const k=keys();if(!k.igtok)throw new Error('Add your Instagram access token in Settings');
  const ig=/^IG/.test(k.igtok),host=ig?'https://graph.instagram.com/v22.0/':'https://graph.facebook.com/v22.0/',id=k.igid||(ig?'me':'');
  if(!id)throw new Error('Add your Instagram account ID in Settings (required for Facebook-login tokens)');
  const items=[];let url=host+id+'/media?'+new URLSearchParams({fields:'id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count',limit:50,access_token:k.igtok});
  for(let i=0;i<4&&url;i++){const j=await jget(url);items.push(...(j.data||[]));url=j.paging&&j.paging.next}
  let ix=0,bad=0;const q=items.slice(0,60);
  await Promise.all([0,1,2,3].map(async()=>{while(ix<q.length){const m=q[ix++];try{const r=await jget(host+m.id+'/insights?'+new URLSearchParams({metric:'views,shares',access_token:k.igtok}));for(const d of r.data||[])m['_'+d.name]=d.values&&d.values[0]&&d.values[0].value}catch(e){bad++}}}));
  if(bad)warn.push('Instagram: view counts unavailable for '+bad+' posts');
  return items.map(m=>({src:'instagram',ext:m.id,title:(m.caption||'Instagram post').split('\n')[0].slice(0,90),date:String(m.timestamp).slice(0,10),thumb:m.thumbnail_url||m.media_url||'',url:m.permalink,type:m.media_product_type=='REELS'?'Reel':'Post',views:m._views,likes:m.like_count,comments:m.comments_count,shares:m._shares}))};

// TikTok: Display API. Sign in once (loopback redirect http://127.0.0.1:53682/callback/), or paste an access token in Settings.
const TTR='http://127.0.0.1:53682/callback/';
function ttConnect(){return new Promise((res,rej)=>{const k=keys();if(!k.ttkey||!k.ttsec)return rej(new Error('Add your TikTok client key and secret in Settings first'));
  const ver=crypto.randomBytes(32).toString('hex'),chal=crypto.createHash('sha256').update(ver).digest('hex'),state=crypto.randomBytes(8).toString('hex');
  const srv=http.createServer(async(q,s)=>{const u=new URL(q.url,'http://x');if(!u.pathname.startsWith('/callback')){s.end('Waiting for TikTok...');return}
    const code=u.searchParams.get('code');if(!code||u.searchParams.get('state')!==state){s.end('Sign-in failed. Close this tab and try again.');srv.close();return rej(new Error(u.searchParams.get('error_description')||'TikTok sign-in failed'))}
    s.end('Connected. You can close this tab and return to DeepLook.');srv.close();
    try{const t=await jget('https://open.tiktokapis.com/v2/oauth/token/',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_key:k.ttkey,client_secret:k.ttsec,code,grant_type:'authorization_code',redirect_uri:TTR,code_verifier:ver})});
      if(!t.access_token)throw new Error(t.error_description||'TikTok did not return a token');
      putKeys({...keys(),tt:{access:t.access_token,refresh:t.refresh_token,exp:Date.now()+t.expires_in*1000-6e4}});res(true)}catch(e){rej(e)}});
  srv.on('error',e=>rej(new Error('Port 53682 is busy: '+e.message)));
  srv.listen(53682,'127.0.0.1',()=>shell.openExternal('https://www.tiktok.com/v2/auth/authorize/?'+new URLSearchParams({client_key:k.ttkey,scope:'user.info.basic,user.info.stats,video.list',response_type:'code',redirect_uri:TTR,state,code_challenge:chal,code_challenge_method:'S256'})));
  setTimeout(()=>{srv.close();rej(new Error('Sign-in timed out'))},3e5)})}
async function ttAccess(){const k=keys();
  if(k.tt){if(Date.now()<k.tt.exp)return k.tt.access;
    const t=await jget('https://open.tiktokapis.com/v2/oauth/token/',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_key:k.ttkey,client_secret:k.ttsec,grant_type:'refresh_token',refresh_token:k.tt.refresh})});
    if(!t.access_token)throw new Error('TikTok login expired. Press Connect TikTok again.');k.tt={access:t.access_token,refresh:t.refresh_token||k.tt.refresh,exp:Date.now()+t.expires_in*1000-6e4};putKeys(k);return k.tt.access}
  if(k.tttok)return k.tttok;throw new Error('Connect TikTok first (Settings)')}
SYNC.tiktok=async()=>{const tok=await ttAccess(),out=[];let cur;
  for(let i=0;i<8;i++){const j=await jget('https://open.tiktokapis.com/v2/video/list/?fields=id,title,video_description,cover_image_url,share_url,create_time,view_count,like_count,comment_count,share_count,duration',{method:'POST',headers:{Authorization:'Bearer '+tok,'Content-Type':'application/json'},body:JSON.stringify({max_count:20,...(cur?{cursor:cur}:{})})});
    if(j.error&&j.error.code&&j.error.code!='ok')throw new Error(j.error.message||j.error.code);
    for(const v of (j.data&&j.data.videos)||[])out.push({src:'tiktok',ext:String(v.id),title:(v.title||v.video_description||'TikTok').split('\n')[0].slice(0,90),date:new Date(v.create_time*1000).toISOString().slice(0,10),thumb:v.cover_image_url||'',url:v.share_url||'',type:'Short',views:v.view_count,likes:v.like_count,comments:v.comment_count,shares:v.share_count});
    if(!(j.data&&j.data.has_more))break;cur=j.data.cursor}
  return out};

// ---- Follower counts (whatever each platform exposes) ----
ipcMain.handle('plat:followers',async()=>{const out={},warn=[],k=keys();
  if(k.tok){try{const c=await g('https://www.googleapis.com/youtube/v3/channels?part=statistics,snippet&mine=true'),x=c.items&&c.items[0];if(x&&!x.statistics.hiddenSubscriberCount)out.youtube={count:+x.statistics.subscriberCount,name:x.snippet.customUrl||x.snippet.title}}catch(e){warn.push('YouTube: '+e.message)}}
  if(k.igtok){try{const ig=/^IG/.test(k.igtok),id=k.igid||(ig?'me':'');const j=await jget((ig?'https://graph.instagram.com/v22.0/':'https://graph.facebook.com/v22.0/')+id+'?'+new URLSearchParams({fields:'followers_count,username',access_token:k.igtok}));if(j.followers_count!=null)out.instagram={count:j.followers_count,name:j.username?'@'+j.username:''}}catch(e){warn.push('Instagram: '+e.message)}}
  if(k.tt||k.tttok){try{const j=await jget('https://open.tiktokapis.com/v2/user/info/?fields=display_name,follower_count',{headers:{Authorization:'Bearer '+await ttAccess()}});if(j.error&&j.error.code&&j.error.code!='ok')throw new Error(j.error.message||j.error.code);const u=j.data&&j.data.user;if(u&&u.follower_count!=null)out.tiktok={count:u.follower_count,name:u.display_name||''}}catch(e){warn.push('TikTok: '+e.message+' (press Connect TikTok again so the follower permission is granted)')}}
  if(k.kick){try{const r=await net.fetch('https://kick.com/api/v2/channels/'+cp(k.kick),{headers:{Accept:'application/json'}});const j=JSON.parse(await r.text());const n=j.followers_count!=null?j.followers_count:j.followersCount;if(n!=null)out.kick={count:n,name:k.kick}}catch(e){}}
  return{out,warn}});

// ---- Competitor scan: public YouTube uploads of tracked creators ----
ipcMain.handle('comp:scan',async(e,list)=>{const res=[];
  for(const c of list){try{let cid=c.cid;
    if(!cid){const h=String(c.handle||'').trim().replace(/^https?:\/\/(www\.)?youtube\.com\/(channel\/|@)?/i,'').replace(/^@/,'').replace(/[/?].*$/,'');if(!h)throw new Error('add a YouTube @handle');
      if(/^UC[\w-]{20,}$/.test(h))cid=h;else{let j=await g('https://www.googleapis.com/youtube/v3/channels?part=id&forHandle='+cp('@'+h));cid=j.items&&j.items[0]&&j.items[0].id;
        if(!cid){j=await g('https://www.googleapis.com/youtube/v3/search?'+new URLSearchParams({part:'snippet',type:'channel',maxResults:1,q:h}));cid=j.items&&j.items[0]&&j.items[0].snippet.channelId}}}
    if(!cid)throw new Error('channel not found on YouTube');
    const ch=await g('https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics,contentDetails&id='+cid),x=ch.items&&ch.items[0];if(!x)throw new Error('channel not found');
    const pl=await g('https://www.googleapis.com/youtube/v3/playlistItems?'+new URLSearchParams({part:'contentDetails',playlistId:x.contentDetails.relatedPlaylists.uploads,maxResults:50})),ids=pl.items.map(i=>i.contentDetails.videoId);
    const vs=ids.length?await g('https://www.googleapis.com/youtube/v3/videos?'+new URLSearchParams({part:'snippet,statistics,contentDetails',id:ids.join(',')})):{items:[]};
    res.push({id:c.id,cid,title:x.snippet.title,subs:x.statistics.hiddenSubscriberCount?null:+x.statistics.subscriberCount,
      vids:vs.items.map(v=>{const th=v.snippet.thumbnails||{},t=th.medium||th.high||th.default||{},sec=isoSec(v.contentDetails&&v.contentDetails.duration),st=v.statistics||{};
        return{id:v.id,title:v.snippet.title,date:v.snippet.publishedAt.slice(0,10),views:+(st.viewCount||0),likes:+(st.likeCount||0),comments:+(st.commentCount||0),thumb:t.url||'',type:v.liveStreamingDetails?'Stream':(sec&&sec<=180?'Short':'Video')}})})
  }catch(err){res.push({id:c.id,error:err.message})}}
  return res});

// ---- AI workers (Anthropic API with web search) ----
// One entry point for every AI worker. Works with free providers (Gemini, Groq, OpenRouter, local Ollama) and paid ones (Anthropic, OpenAI).
const PROV={anthropic:{m:'claude-sonnet-5-5'},gemini:{m:'gemini-2.5-flash'},grok:{m:'grok-4.7',base:'https://api.x.ai/v1'},groq:{m:'llama-3.3-70b-versatile',base:'https://api.groq.com/openai/v1'},openrouter:{m:'meta-llama/llama-3.3-70b-instruct:free',base:'https://openrouter.ai/api/v1'},openai:{m:'gpt-4o-mini',base:'https://api.openai.com/v1'},custom:{m:'llama3.1',base:'http://localhost:11434/v1'}};
const UA={'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36'};
async function ddg(q){try{const r=await net.fetch('https://html.duckduckgo.com/html/?q='+cp(q),{headers:UA}),h=await r.text(),out=[],re=/<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;let m;
  const cl=t=>t.replace(/<[^>]+>/g,'').replace(/&amp;/g,'&').replace(/&#x27;|&quot;/g,"'").replace(/\s+/g,' ').trim();
  while((m=re.exec(h))&&out.length<6){let u=m[1];const x=/uddg=([^&]+)/.exec(u);if(x)u=decodeURIComponent(x[1]);out.push('- '+cl(m[2])+' ('+u+'): '+cl(m[3]))}return out.join('\n')}catch(e){return''}}
async function llm({system,messages,web,max,search}){const k=keys(),p=k.aiprov||(k.ai?'anthropic':'');
  if(!p)throw new Error('Set AI_PROVIDER and AI_KEY in Vercel environment variables. Gemini, Groq and OpenRouter have free plans.');
  const cfg=PROV[p];if(!cfg)throw new Error('Unknown AI provider');if(p!='custom'&&!k.ai)throw new Error('Set AI_KEY (your '+p+' API key) in Vercel environment variables');
  const model=(k.model&&!(p!='anthropic'&&/^claude/i.test(k.model)))?k.model:cfg.m;max=max||2000;let msgs=messages.map(m=>({role:m.role,content:String(m.content||'')}));
  if(p=='anthropic'){
    for(let i=0;i<6;i++){const body={model,max_tokens:max,system,messages:msgs};if(web)body.tools=[{type:'web_search_20250305',name:'web_search',max_uses:web}];
      const r=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',headers:{'x-api-key':k.ai,'anthropic-version':'2023-06-01','content-type':'application/json'},body:JSON.stringify(body)});
      const j=await r.json();if(!r.ok)throw new Error(j.error&&j.error.message||'API error');
      if(j.stop_reason=='pause_turn'){msgs=[...msgs,{role:'assistant',content:j.content}];continue}
      return j.content.filter(b=>b.type=='text').map(b=>b.text).join('')}
    throw new Error('That took too long. Try a narrower question.')}
  if(p=='gemini'){const url='https://generativelanguage.googleapis.com/v1beta/models/'+cp(model)+':generateContent?key='+cp(k.ai);
    const call=async tools=>{const body={systemInstruction:{parts:[{text:system}]},contents:msgs.map(m=>({role:m.role=='assistant'?'model':'user',parts:[{text:m.content||'.'}]})),generationConfig:{maxOutputTokens:max}};if(tools)body.tools=[{google_search:{}}];
      const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),j=await r.json().catch(()=>({}));return{r,j}};
    let{r,j}=await call(!!web);if(!r.ok&&web&&r.status==400)({r,j}=await call(false));
    if(!r.ok)throw new Error(r.status==429?'Gemini free limit reached. Wait a minute, or change AI_PROVIDER in Vercel.':(j.error&&j.error.message)||'Gemini error '+r.status);
    const c=j.candidates&&j.candidates[0];if(!c||!c.content)throw new Error('Gemini returned nothing'+(c&&c.finishReason?' ('+c.finishReason+')':''));return c.content.parts.map(x=>x.text||'').join('')}
  // OpenAI-compatible: Groq, OpenRouter, OpenAI, Ollama or any custom base URL. No built-in web search, so fetch a few results for the model.
  const base=(p=='custom'?(k.aiurl||cfg.base):cfg.base).replace(/\/$/,'');let sys=system;
  if(web){const qs=(search&&search.length?search:[msgs[msgs.length-1].content.slice(0,120)]).slice(0,3),rs=(await Promise.all(qs.map(ddg))).filter(Boolean);
    if(rs.length)sys+='\n\nWEB SEARCH RESULTS (fetched just now; use them, do not invent beyond them):\n'+rs.join('\n')}
  const r=await fetch(base+'/chat/completions',{method:'POST',headers:{'content-type':'application/json',...(k.ai?{Authorization:'Bearer '+k.ai}:{})},body:JSON.stringify({model,max_tokens:max,messages:[{role:'system',content:sys},...msgs]})}),j=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(r.status==429?'Rate limit reached for this provider. Wait a minute or change AI_PROVIDER in Vercel.':(j.error&&(j.error.message||j.error))||'AI error '+r.status);
  return(j.choices&&j.choices[0]&&j.choices[0].message&&j.choices[0].message.content)||''}
const claude=(system,messages,web,max,search)=>llm({system,messages,web,max,search});
ipcMain.handle('ai:run',(e,{system,prompt,web,max,search})=>llm({system:system||'You are a careful analyst for a content creator.',messages:[{role:'user',content:prompt}],web:web?3:0,max:max||2500,search}));
ipcMain.handle('ai:ask',(e,{system,messages})=>claude(system,messages,5,2000,[messages[messages.length-1].content.slice(0,120)]));

const J='Reply with ONLY a JSON array of objects. No prose before or after it and no code fences.';
const day=()=>new Date().toDateString();
const TASKS={
ideas:{web:8,max:4500,p:(n,c)=>`You research video ideas for a YouTube channel in this niche: ${n}\nToday is ${day()}. Use web search to find what is happening right now: releases, news, trends, rising videos, and gaps that competitors have not covered.\nPropose 5 video ideas. Each item has these keys: title (a strong working video title), pitch (3 to 5 sentences: what the video is, the arc, and why a viewer clicks and stays), thumb (one concrete thumbnail concept), why (why this should be made now, with specific dates or events), sources (an array of {title,url} for pages you actually found).\nNever invent facts or URLs. Do not repeat or closely match anything under AVOID. Use LIKED and DISLIKED (with the reasons) to learn what this creator wants.\n${c}\n${J}`},
outliers:{web:8,max:4000,p:(n,c)=>`Niche: ${n}\nToday is ${day()}. Use web search to find up to 6 specific recent videos in this niche that clearly over-performed or under-performed against their own channel's norm. Prefer the saved channels and similar ones.\nEach item has these keys: title, channel, url, views (as found, text), kind ("good" or "bad"), why (two sentences on what drove the result). Only include what your sources support. Return fewer items rather than guessing.\n${c}\n${J}`},
patterns:{web:0,max:3000,p:(n,c)=>`Niche: ${n}\nFrom the evidence below (outlier videos, competitor titles, saved shorts notes, liked ideas, the creator's own videos), find up to 5 repeatable patterns in titles, thumbnails, topics or formats this creator can use.\nEach item has these keys: title (short name), detail (how it works and how to apply it), ev (the specific examples from the evidence). Use only the evidence given.\n${c}\n${J}`}};
const parse=t=>{const a=t.indexOf('[{'),b=t.lastIndexOf('}]');if(a<0||b<a)throw new Error('The agent did not return a usable list. Try again.');try{return JSON.parse(t.slice(a,b+2))}catch(x){throw new Error('The agent returned malformed data. Try again.')}};
ipcMain.handle('ai:json',async(e,{task,niche,ctx})=>{const T=TASKS[task];if(!T)throw new Error('Unknown task');
  return parse(await claude('You are a careful research assistant for YouTube creators. Follow the output format exactly.',[{role:'user',content:T.p(niche,ctx)}],T.web,T.max,task=='ideas'?[niche+' new game releases this week',niche+' trending videos']:task=='outliers'?[niche+' youtube video views far above channel average']:[]))});

// ---- Web overrides: sign-in and key entry happen outside the app ----
H['keys:save']=async()=>{throw new Error('On the web, keys are set in Vercel (Project > Settings > Environment Variables), not in the app.')};
H['g:connect']=async()=>{const k=keys();if(!k.gid||!k.gsec)throw new Error('Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Vercel first');if(k.tok)return true;throw new Error('NEEDS_GOOGLE_SIGNIN')};
H['plat:connect']=async(e,n)=>{if(n=='tiktok'){if(keys().tt||keys().tttok)return true;throw new Error('Set TIKTOK_TOKEN in Vercel (TikTok access token)')}throw new Error('Nothing to connect for '+n+'. Set its keys in Vercel.')};
require('./agents').register(H,{llm,ddg});
module.exports={H,SCOPES,gToken,keys};
