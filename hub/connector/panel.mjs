/** The tool's own tab. Everything it shows is set as text, so a site's content can never run here. */
export const panel = `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>Financial Hub · חיבור חשבונות</title><style>
body{font:15px/1.5 system-ui,sans-serif;margin:0;background:#f5f7fa;color:#15233c}main{max-width:760px;margin:auto;padding:24px 16px 80px}h1{font-size:22px;margin:0}
.card{background:#fff;border:1px solid #e3e8ef;border-radius:12px;padding:16px;margin-top:14px}.row{display:flex;flex-wrap:wrap;gap:8px;align-items:end}.muted{color:#5b6b82;font-size:13px}
input,select{font:inherit;padding:8px;border:1px solid #cdd5e0;border-radius:8px;min-width:0;flex:1 1 160px}button{font:inherit;padding:8px 12px;border-radius:8px;border:1px solid #0f766e;background:#fff;color:#0f766e;cursor:pointer}
button.main{background:#0f766e;color:#fff}button.del{border-color:transparent;color:#b42318}button:disabled{opacity:.5}#msg{position:sticky;top:0;background:#fff8e1;border:1px solid #f1dc9a;border-radius:8px;padding:10px;margin-top:12px}ul{margin:6px 0;padding-inline-start:20px}[hidden]{display:none!important}
</style></head><body><main><h1>חיבור חשבונות</h1><p class="muted">הכלי רק קורא מספרים. סיסמאות נשמרות במאגר הסיסמאות של המחשב ולא נשלחות ל-Hub.</p><div id="msg" role="status" hidden></div>
<section class="card" id="connect"><b>חיבור ל-Hub</b><p class="muted">את הקוד יוצרים ב-Hub: הגדרות, חיבור חשבונות.</p><div class="row"><input id="address" dir="ltr" aria-label="כתובת ה-Hub" placeholder="https://"><input id="token" type="password" dir="ltr" aria-label="קוד חיבור" placeholder="קוד חיבור"><button class="main" id="doConnect">חבר</button></div></section>
<section class="card" id="picked" hidden><b>המספר שנבחר: <span id="amount" dir="ltr"></span></b><div class="row" style="margin-top:8px"><select id="account" aria-label="חשבון"></select><select id="field" aria-label="מה המספר"><option value="value">שווי החשבון</option><option value="shares">מספר מניות</option></select><button id="pickDate">בחר תאריך מהדף</button><button class="main" id="keep">שמור</button><button id="drop">בטל</button></div><p class="muted" id="date"></p></section>
<div id="sites"></div>
<section class="card" id="add"><b>הוספת אתר</b><div class="row" style="margin-top:8px"><input id="name" aria-label="שם" placeholder="שם, למשל UBS"><input id="url" dir="ltr" aria-label="כתובת" placeholder="כתובת דף הכניסה"><button class="main" id="doAdd">הוסף</button></div></section>
<section class="card" id="auto"><div class="row"><button class="main" id="runAll">עדכן את כל האתרים</button><select id="every" aria-label="תזמון"><option value="off">בלי תזמון</option><option value="day">כל יום ב-20:00</option><option value="week">כל יום ראשון ב-20:00</option></select></div></section>
</main><script>
const $=(id)=>document.getElementById(id);const go=(a,p)=>window.hub(a,p);const el=(t,x,c)=>{const e=document.createElement(t);if(x)e.textContent=x;if(c)e.className=c;return e};
$("doConnect").onclick=()=>{const token=$("token").value;$("token").value="";go("connect",{address:$("address").value,token})};
$("doAdd").onclick=()=>{go("add",{name:$("name").value,url:$("url").value});$("name").value=$("url").value=""};
$("pickDate").onclick=()=>go("pickDate");$("drop").onclick=()=>go("drop");$("keep").onclick=()=>go("keep",{accountId:$("account").value,field:$("field").value});
$("account").onchange=()=>{$("field").value=$("account").selectedOptions[0]?.dataset.kind==="rsu"?"shares":"value"};
$("runAll").onclick=()=>go("run",{});$("every").onchange=()=>go("every",{every:$("every").value});
let filled=false;
window.render=(s)=>{
  $("msg").hidden=!(s.message||s.busy);$("msg").textContent=s.message||"עובד…";
  $("connect").hidden=s.connected;if(!filled&&s.hub){$("address").value=s.hub;filled=true}
  for(const id of["add","auto"])$(id).hidden=!s.connected;$("runAll").hidden=!s.sites.some(x=>x.fields.length);$("every").hidden=!s.canSchedule||!s.sites.some(x=>x.fields.length);$("every").value=s.every;
  $("picked").hidden=!s.picked;
  if(s.picked){$("amount").textContent=s.picked.amount.value.toLocaleString("en-US",{maximumFractionDigits:4})+" "+(s.picked.amount.currency||"");$("date").textContent=s.pickedDate?"נכון לתאריך "+s.pickedDate:"בלי תאריך מהדף, המספר יירשם לפי יום הקריאה. בפנסיה ובגמל כדאי לבחור את תאריך היתרה.";
    if($("account").options.length!==s.accounts.length+1){$("account").replaceChildren(new Option("בחרו חשבון",""),...s.accounts.map(a=>{const o=new Option(a.name,a.id);o.dataset.kind=a.kind;return o}))}}else $("account").replaceChildren();
  $("sites").replaceChildren(...(s.connected?s.sites:[]).map(x=>{const c=el("section","","card");c.append(el("b",x.name)," ",el("span",x.host,"muted"));
    if(x.fields.length){const u=el("ul");u.append(...x.fields.map(f=>el("li",f)));c.append(u)}if(x.result)c.append(el("p",x.result,"muted"));
    const r=el("div","","row");const b=(t,a,k)=>{const e=el("button",t,k);e.onclick=()=>go(a,{id:x.id});r.append(e)};
    b("פתח","open");b("בחר מספר","pick");if(x.login)b("שכח פרטי כניסה","forget");else b("זכור פרטי כניסה","remember");if(x.fields.length)b("עדכן","run","main");b("מחק","remove","del");c.append(r);return c}));
  for(const e of document.querySelectorAll("button,select"))e.disabled=!!s.busy;
};
</script></body></html>`;
