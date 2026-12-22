import {createSocialClient} from './social-client.js';
import {createClient} from '@supabase/supabase-js';
import {config} from './config.js';
export const configured = Boolean(config.supabaseUrl && config.supabaseKey);
export const googleReady = configured && config.googleEnabled === true;
export const client = configured ? createClient(config.supabaseUrl,config.supabaseKey,{auth:{flowType:'pkce',detectSessionInUrl:true,persistSession:true,autoRefreshToken:true}}) : null;
export let user = null;
export let trainingReady=false,skillWorkoutsReady=false,coreCatalogReady=false,skillStartReady=false,mobilityReady=false,trainingVersion=0,lateCheckinReady=false,schemaInstalled=null;
let revision=0;
export const currentRevision=()=>revision;
const check = ({data,error})=>{if(error)throw error;return data;};
// Offline start: the last state this device loaded or saved, with the account and the database's feature
// flags, so the app opens to your own data without a network instead of the login screen. Cleared on logout.
const CACHE='arc-cloud-cache';
export const isOffline=e=>(typeof navigator!=='undefined'&&navigator.onLine===false)||/failed to fetch|fetch failed|load failed|network|timed? ?out|internet connection/i.test(String(e?.message||e||''));
function remember(payload){if(!payload||!user)return;try{localStorage.setItem(CACHE,JSON.stringify({uid:user.id,user:{id:user.id,created_at:user.created_at,user_metadata:{full_name:user.user_metadata?.full_name||''}},revision,payload,flags:{trainingReady,skillWorkoutsReady,coreCatalogReady,skillStartReady,mobilityReady,trainingVersion,lateCheckinReady,schemaInstalled}}));}catch{/* full storage: the app still works online */}}
const forget=()=>{try{localStorage.removeItem(CACHE);}catch{}};
export function offlineStart(){let c=null;try{c=JSON.parse(localStorage.getItem(CACHE)||'null');}catch{}if(!c?.payload||!c.user?.id||(user&&user.id!==c.uid))return null;user=user||c.user;revision=Number(c.revision)||0;({trainingReady,skillWorkoutsReady,coreCatalogReady,skillStartReady,mobilityReady,trainingVersion,lateCheckinReady,schemaInstalled}={trainingReady,skillWorkoutsReady,coreCatalogReady,skillStartReady,mobilityReady,trainingVersion,lateCheckinReady,schemaInstalled,...c.flags});return c.payload;}
export async function initialize(){if(!client)return null;const session=check(await client.auth.getSession());user=session.session?.user||null;if(user){try{const result=await client.rpc('training_expansion_ready');trainingReady=result.data>=9;skillWorkoutsReady=result.data>=10;coreCatalogReady=result.data>=14;skillStartReady=result.data>=15;mobilityReady=result.data>=20;trainingVersion=Number(result.data)||0;}catch{trainingReady=false;}try{lateCheckinReady=(await client.rpc('late_checkin_ready')).data===true;}catch{lateCheckinReady=false;}try{const r=await client.rpc('schema_status');schemaInstalled=r.error?null:r.data?.installed||null;}catch{schemaInstalled=null;}}return user;}
export async function login(){if(!googleReady)throw Error('Google-inloggningen väntar på att OAuth-klienten aktiveras i Supabase.');check(await client.auth.signInWithOAuth({provider:'google',options:{redirectTo:location.origin+location.pathname,queryParams:{prompt:'select_account'}}}));}
export async function logout(){forget();if(client)check(await client.auth.signOut());user=null;}
// GDPR erasure: remove the photo files (the Storage API is the only way), then every row and the sign-in (040).
export async function deleteAccount(){forget();if(!client||!user)throw Error('Logga in först.');const bucket=client.storage.from('arc-photos');for(const folder of ['avatar','body','posts']){for(let round=0;round<50;round++){const {data,error}=await bucket.list(`${user.id}/${folder}`,{limit:100});if(error||!data?.length)break;const paths=data.filter(f=>f.name&&f.id!==null).map(f=>`${user.id}/${folder}/${f.name}`);if(!paths.length)break;const {error:removeError}=await bucket.remove(paths);if(removeError||data.length<100)break;}}check(await client.rpc('delete_my_account'));await client.auth.signOut().catch(()=>{});user=null;}
export async function load(){const row=check(await client.from('user_states').select('payload,revision').eq('user_id',user.id).maybeSingle());revision=row?.revision||0;remember(row?.payload);return row?.payload||null;}
// `expected` is the revision the payload builds on; the save queue passes its own, so that a reload in between cannot make an old screen look current.
export async function save(payload,expected=null){const result=check(await client.rpc('save_arc_state_v3',{p_payload:payload,p_expected_revision:expected??revision}));revision=Math.max(revision,Number(result.revision)||0);remember(result.payload);return result.payload;}
export async function mySquad(){const memberships=check(await client.from('squad_members').select('squad_id').eq('user_id',user.id));if(!memberships?.length)return null;return check(await client.from('squads').select('id,name,created_by').eq('id',memberships[0].squad_id).single());}
export async function friendsOverview(){return check(await client.rpc('friends_overview'))||[];}
export async function myFriendCode(){return check(await client.rpc('my_friend_code'));}
export async function requestFriend(code){return check(await client.rpc('request_friend',{p_code:code}));}
export async function requestFriendMember(userId){return check(await client.rpc('request_friend_member',{p_user:userId}));}
export async function respondFriend(id,accept){return check(await client.rpc('respond_friend',{p_id:id,p_accept:accept}));}
export async function memberProfile(id){return check(await client.rpc('member_profile',{p_user:id}))?.[0]||null;}
export async function removeFriend(id){return check(await client.rpc('remove_friend',{p_id:id}));}
export async function createSquad(name){return check(await client.rpc('create_squad',{p_name:name}));}
export async function joinSquad(code){return check(await client.rpc('join_squad',{p_code:code.trim()}));}
export async function invite(squadId){return check(await client.rpc('get_squad_code',{p_squad:squadId}));}
const socialClient=createSocialClient(client,()=>user);
export async function social(squad){if(!squad)return {posts:[],members:[],missions:[]};const [posts,members,missions,missionCounts,activityStatus,trainingStatus,avatarStatus]=await Promise.all([
 socialClient.feed(squad),
 client.rpc('squad_progress',{p_squad:squad.id}),
 client.from('missions').select('*').eq('squad_id',squad.id).order('created_at',{ascending:false}),client.rpc('mission_progress',{p_squad:squad.id}),client.rpc('squad_activity_ready'),client.rpc('squad_training_streaks',{p_squad:squad.id}),client.rpc('squad_avatars',{p_squad:squad.id})]);const counts=check(missionCounts),training=trainingStatus.error?[]:trainingStatus.data||[],avatars=avatarStatus.error?[]:avatarStatus.data||[];const [workouts,choice]=await Promise.all([client.rpc('squad_workout_feed',{p_squad:squad.id}),client.rpc('squad_feed_choice_ready')]);const choiceReady=choice.data===true;let photos=[];if(choiceReady)try{photos=await socialClient.photoReactions(posts.map(p=>p.id));}catch{photos=[];}return {workoutReady:!workouts.error,activityReady:activityStatus.data===true,choiceReady,posts:posts.map(p=>({...p,workout:workouts.data?.find(w=>w.post_id===p.id)?.workout,photoReactions:photos.filter(r=>r.post_id===p.id)})),members:check(members).map(m=>({...m,...(training.find(t=>t.user_id===m.user_id)||{}),photo:avatars.find(a=>a.user_id===m.user_id)?.photo||null})),missions:check(missions).map(m=>({...m,completed:counts.find(c=>c.id===m.id)?.completed||0}))};}
export const publish=(...args)=>socialClient.publish(...args);
export const react=(...args)=>socialClient.react(...args);
export const removePost=id=>socialClient.remove(id);
export const attachPostPhoto=(id,path)=>socialClient.attach(id,path);
export const attachActivityPhoto=(event,path)=>socialClient.attachActivity(event,path);
export const photoReact=(post,path)=>socialClient.photoReact(post,path);
export async function upload(blob,kind){const path=`${user.id}/${kind}/${crypto.randomUUID()}.jpg`;check(await client.storage.from('arc-photos').upload(path,blob,{contentType:'image/jpeg',upsert:false}));return path;}
const signed=new Map();
export async function imageUrl(path,refresh=false){if(!path)return '';const cached=signed.get(path);if(!refresh&&cached&&cached.expires>Date.now())return cached.url;const data=check(await client.storage.from('arc-photos').createSignedUrl(path,300));signed.set(path,{url:data.signedUrl,expires:Date.now()+240000});return data.signedUrl;}
export async function removeImage(path){check(await client.storage.from('arc-photos').remove([path]));signed.delete(path);}
export async function createMission(squad,name,target,deadline){return check(await client.from('missions').insert({squad_id:squad.id,created_by:user.id,name,target,deadline}).select().single());}
// Push notifications (029): register or remove this device for streak reminders.
export async function savePush(sub,hour,lang){const k=sub.keys||{};check(await client.rpc('save_push_subscription',{p_endpoint:sub.endpoint,p_p256dh:k.p256dh,p_auth:k.auth,p_hour:hour,p_lang:lang}));}
export async function pushReactions(on){check(await client.rpc('set_push_reactions',{p_on:on}));}
export async function nudge(id){return check(await client.rpc('nudge_member',{p_user:id}));}
export async function pushWeekly(on){check(await client.rpc('set_push_weekly',{p_on:on}));}
export async function pushSquad(on){check(await client.rpc('set_push_squad',{p_on:on}));}
export async function scheduleRestPush(seconds){check(await client.rpc(seconds?'schedule_rest_push':'cancel_rest_push',seconds?{p_seconds:seconds}:{}));}
export async function removePush(endpoint){check(await client.rpc('remove_push_subscription',{p_endpoint:endpoint}));}
