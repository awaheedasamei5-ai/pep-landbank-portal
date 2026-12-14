const assert = require("node:assert/strict");
const { chromium, expect } = require("@playwright/test");
const app = new URL(process.env.PALMSTEAD_PIPELINE_ORIGIN || "http://127.0.0.1:21760");
const api = new URL(process.env.PALMSTEAD_PIPELINE_API || "http://127.0.0.1:21761");
assert.equal(app.hostname, "127.0.0.1");
assert.equal(api.hostname, "127.0.0.1");
assert.notEqual(app.origin, api.origin);
const id = (number) => "ca101010-1234-4abc-8010-" + String(number).padStart(12, "0");
const actors = [
  { id: id(1), agent_key: "call-fixture-staff", name: "Fictional staff", role: "agent", active: true, email: "staff@example.test" },
  { id: id(2), agent_key: "call-fixture-manager", name: "Fictional manager", role: "manager", active: true, email: "manager@example.test" },
  ...[3, 4, 5].map(n => ({ id:id(n), agent_key:"fixture-staff-"+n, name:"Fictional Staff "+n,
    role:"agent", active:true, email:"staff"+n+"@example.test" })),
];
const day = "2026-12-14";
const tasks = [1,2,3,4].map((n,i)=>({
  id:id(100+n),title:n===4?"Fourth task missing times":"Task "+n,status:n===4?"done":"open",
  assigned_to:actors[0].agent_key,item_date:day,start_time:n===4?null:"08:"+["00","20","40"][i],
  end_time:n===4?null:["08:20","08:40","09:00"][i]
}));
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PALMSTEAD_PIPELINE_CHROMIUM || undefined,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-background-networking", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  try {
    for (const [i,actor] of [actors[0],actors[1]].entries()) {
      const manager = actor.role === "manager";
      const media=[];
      const foreign=[];
      let observeCompanion=false;
      const scriptErrors=[];
      const context = await browser.newContext({
        viewport: i % 2 ? { width: 1440, height: 880 } : { width: i===4?320:390, height: 800 },
        timezoneId: "Pacific/Auckland",
        reducedMotion: i===0 || i===4 ? "no-preference" : "reduce",
        serviceWorkers: "block",
      });
      const expires = Math.floor(Date.parse(day+"T09:01:00Z") / 1000) + 3600;
      const token = ["eyJhbGciOiJIUzI1NiJ9", Buffer.from(JSON.stringify({ exp: expires, sub: actor.id, role: "authenticated" })).toString("base64url"), "fixture"].join(".");
      const session = { access_token: token, refresh_token: "fixture", expires_at: expires, token_type: "bearer",
        user: { id: actor.id, email: actor.email, role: "authenticated", aud: "authenticated", app_metadata: {}, user_metadata: {} } };
      const probes=[];
      let repaired=true, saved=0, linkedReads=0, streakReads=0, visitReads=0;
      const denied=i===2;
      let authCalls=0, logoutCalls=0, meterCalls=0;
      if(i===4) await context.addInitScript(() => {const original=HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext=function(id,...args){ return id==="webgl2" ? null : original.call(this,id,...args); };});
      await context.routeWebSocket((url) => url.origin === api.origin.replace("http:", "ws:"), (socket) => socket.close());
      await context.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if(url.pathname.startsWith("/satisfaction-meter/") || url.pathname.includes("model-viewer"))media.push(url.pathname);
        if (url.origin === app.origin) return ["GET", "HEAD"].includes(request.method()) ? route.continue() : route.abort();
        if (url.origin !== api.origin){ if(observeCompanion && /^https?:$/.test(url.protocol))foreign.push(url.href); return route.abort();}
        const cors = { "access-control-allow-origin": app.origin, "access-control-allow-headers": "*",
          "access-control-allow-methods": "GET,POST,PATCH,OPTIONS", "access-control-expose-headers": "content-range" };
        if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
        const send = (json, status = 200, headers = {}) => route.fulfill({ json, status, headers: { ...cors, ...headers } });
        const object = request.headers().accept?.includes("vnd.pgrst.object");
        const table = url.pathname.split("/").at(-1);
        if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
          const body=request.postDataJSON();
          authCalls++;
          assert.equal(body.email,actor.email);
          assert.equal(body.password,"SyntheticOnly-Test-123!");
          return send({...session,expires_in:3600});
        }
        if (url.pathname === "/auth/v1/logout") {logoutCalls++; return route.fulfill({status:204,headers:cors});}
        if (url.pathname === "/auth/v1/user") return send(session.user);
        if (table === "has_permission") return send(request.postDataJSON().p_key!=="operations.todos.manage" && !(denied && request.postDataJSON().p_key==="operations.todos.view"));
        if (table === "profiles" && request.method() === "PATCH") return route.fulfill({ status: 204, headers: cors });
        if (table === "read_staff_confirmed_plan_streak") {
          streakReads++;
          assert.ok(!request.postDataJSON() || Object.keys(request.postDataJSON()).length===0);
  
          return send({day,window_start:"2026-12-12",run_count:saved,run_start:saved?day:null,last_confirmed:saved?day:null});
        }
        if (table === "get_company_news_home_cached") {
          return send({server_now:day+"T09:01:00Z",items:i===4?[]:[{id:id(705),headline:"Fictional company update",summary:"A fixture for the order of company news.",category:"general",published_at:day+"T08:00:00Z",expires_at:null,thumbnail:null,thumbnail_revision:null}]});
        }
        if(table === "read_sve_personal_meter") {
          meterCalls++;
          assert.ok(!request.postDataJSON() || Object.keys(request.postDataJSON()).length===0);
          if(i===3) return send({status:"published",month:"2026-11-01",category:"positive",responseBand:"12_19"});
          if(i===4) return send({status:"withheld",month:"2026-11-01"});
          return send({status:"collecting",month:"2026-12-01"});
        }
        if (table === "read_staff_plan_deadline") return send({day,cutoff:"09:30"});
        if (table === "preview_staff_plan_receipt") {
          assert.equal(saved<=1,true);
          if(saved)return send({status:"submitted",day,submitted_at:day+"T09:01:00Z",task_count:4});
          if(!repaired)return send({status:"invalid_slots",day,blockers:[{id:tasks[3].id,title:tasks[3].title,reason:"missing_times"}]});
          return send({status:"ready",day,revision:"0".repeat(32),tasks:tasks.map(t=>({id:t.id,title:t.title,start_at:t.start_time??"09:00",end_at:t.end_time??"09:30",state:t.status}))});
        }
        if (table === "submit_staff_plan_receipt") {saved++;return send({status:"submitted"});}
        if (table==="site_visits") {
          const scoped=url.searchParams.has("attended");
          const detail=url.searchParams.get("select")?.includes("contact");
          if (detail) probes.push({scoped, range:url.searchParams.getAll("visit_date"), agent:url.searchParams.get("agent_key")});
          if (scoped) {
            assert.equal(url.searchParams.get("attended"),"is.null");
            assert.equal(url.searchParams.get("deleted_at"),"is.null");
            assert.equal(url.searchParams.get("agent_key"),manager?null:"eq."+actor.agent_key);
            assert.deepEqual(url.searchParams.getAll("visit_date"),["gte."+day,"lte.2026-12-20"]);
          }
          if(request.method()==="HEAD") return route.fulfill({status:200,headers:{...cors,"content-range":"0-0/1"}});
          const row={id:id(205),name:"Fictional visit client",site:"Fictional estate",visit_date:day,visit_time:"11:30:00",attended:null,status:"Pending",agent_key:actor.agent_key,deleted_at:null};
          const rows=detail&&!scoped?[row,{...row,id:id(206),name:"Fictional historical visit",visit_date:"2026-11-14",attended:true}]:[row];
          return send(rows,200,{"content-range":"0-"+(rows.length-1)+"/"+rows.length});
        }
        if (request.method() !== "GET") return send({ message: "Fixture blocks writes" }, 405);
        const visible = (rows) => {
          if (object) return send(rows[0] ?? null);
          const count = (request.headers().prefer ?? "").includes("count=exact") ? rows.length : "*";
          return send(rows, 200, { "content-range": (rows.length ? "0-" + (rows.length - 1) : "*") + "/" + count });
        };
        if(table==="banners") return visible([{id:id(95),name:"Fixture Repair",status:"needs_maintenance",area:"North",lat:5.62,lng:-.02},{id:id(96),name:"Fixture Placed",status:"placed",area:"South",lat:5.6,lng:-.03}]);
        if(table==="activity_log"&&url.searchParams.get("agent_key")==="eq."+actor.agent_key) return visible([{id:id(91),agent_key:actor.agent_key,lead_id:id(92),action:"Call",method:"Call",created_at:day+"T08:00:00Z"}]);
        if(table==="leads"&&url.searchParams.get("id")?.startsWith("in.")) return visible([{id:id(92),agent_key:actor.agent_key,deleted_at:null}]);
        if (table === "profiles") return object ? send(actor) : visible(url.searchParams.has("id") ? [actor] : actors);
        if (table === "app_config" && object) return send({});
        if (table === "op_todos") {
          const single=url.searchParams.get("id");
          if(single){linkedReads++;assert.equal(single,"eq."+tasks[3].id);assert.equal(url.searchParams.get("assigned_to"),"eq."+actor.agent_key);return visible([tasks[3]]);}
          return visible(url.searchParams.get("item_date")==="eq."+day?tasks.map(t=>({...t,assigned_to:actor.agent_key})):[]);
        }
        return visible([]);
      });
      const page = await context.newPage();
      page.on("pageerror", err=>{ if(observeCompanion)scriptErrors.push(err.message); });
      await page.clock.setFixedTime(new Date(day+"T09:01:00Z"));
      try {
        await page.goto(new URL("/dashboard/default",app).toString(),{timeout:180000});
        await expect(page.getByLabel("Email Address")).toBeVisible({timeout:120000});
        await page.getByLabel("Email Address").fill(actor.email);
        await page.getByLabel("Password",{exact:true}).fill("SyntheticOnly-Test-123!");
        await page.getByRole("button",{name:"Login",exact:true}).click();
        await page.waitForURL("**/dashboard/default",{timeout:45000});
        const panel=page.getByRole("region",{name:"Upcoming Site Visits"});
        await expect(panel.getByText(/1 .*visit in the next 7 days/)).toBeVisible({timeout:30000});
        assert.equal(probes.length,0);
        await panel.getByRole("link",{name:"Open upcoming Site Visits"}).click();
        await page.waitForURL("**/dashboard/site-visits?view=upcoming-week",{timeout:45000});
        await expect(page.getByText("1 visible records")).toBeVisible({timeout:30000});
        await expect(page.getByRole("button",{name:/Fictional visit client/})).toBeVisible();
        assert.ok(probes.length>0&&probes.every(p=>p.scoped&&p.range.length===2));
        await page.getByRole("button",{name:"Open full register"}).click();
        await page.waitForURL("**/dashboard/site-visits",{timeout:45000});
        await expect.poll(()=>probes.some(p=>!p.scoped),{timeout:30000}).toBe(true);
        console.log("PASS "+actor.role+": Home count equals seven-day register; history fetched only when requested");
      } finally {await context.close();}
    }
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
