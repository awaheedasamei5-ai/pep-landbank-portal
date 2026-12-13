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
    for (const [i,actor] of actors.entries()) {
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
      let repaired=true, saved=0, linkedReads=0, streakReads=0;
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
        if (request.method() !== "GET") return send({ message: "Fixture blocks writes" }, 405);
        const visible = (rows) => {
          if (object) return send(rows[0] ?? null);
          const count = (request.headers().prefer ?? "").includes("count=exact") ? rows.length : "*";
          return send(rows, 200, { "content-range": (rows.length ? "0-" + (rows.length - 1) : "*") + "/" + count });
        };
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
        const missions=page.getByRole("region",{name:"Today’s Missions"});
        const meter=page.getByRole("region",{name:"Customer Satisfaction"});
        if(manager) {
          await expect(page.getByRole("link",{name:"Total leads"})).toBeVisible();
          await expect(meter).toHaveCount(0); assert.equal(meterCalls,0);
          await expect(page.getByRole("link",{name:/Open Call Log/})).toHaveCount(0);
          continue;
        }
        await expect(page.getByRole("link",{name:"My leads",exact:true})).toBeVisible();
        await expect(meter).toBeVisible({timeout:15000});
        const calls=page.getByRole("link",{name:/Open Call Log/});
        await expect(calls).toHaveCount(1);
        const callBox=await calls.boundingBox();
        assert.ok(callBox && callBox.width>=80 && callBox.height>=43);
        await expect(page.getByRole("heading",{name:"Client follow-ups"})).toHaveCount(0);
        if(denied) {await expect(missions).toHaveCount(0);continue;}
        await expect(missions.getByRole("region",{name:"Today’s focus"})).toBeVisible();
        await expect(missions.getByRole("region",{name:"Daily tasks"})).toBeVisible();
        const stack=await missions.evaluate(node=>({
          before:node.previousElementSibling?.textContent,
          after:node.nextElementSibling?.textContent,
        }));
        for(const label of ["My leads","Fully paid","Outstanding balance","Open complaints"]) assert.ok(stack.before?.toLowerCase().includes(label.toLowerCase()),label);
        assert.ok(stack.after?.includes("Collections"));
        await expect(missions.getByRole("link",{name:"Open My Schedule"})).toBeVisible();
        if(i!==4){
          const news=page.getByText("Fictional company update",{exact:true}).first();
          await expect(news).toBeVisible();
          const order=await page.evaluate(()=>{
            const marker=[...document.querySelectorAll("main a")].find(e=>e.textContent.includes("My leads"));
            const title=[...document.querySelectorAll("main *")].find(e=>e.children.length===0 && e.textContent.trim()==="Fictional company update");
            const tasks=document.getElementById("home-missions-title");
            return !!(title.compareDocumentPosition(marker)&Node.DOCUMENT_POSITION_FOLLOWING)&&!!(marker.compareDocumentPosition(tasks)&Node.DOCUMENT_POSITION_FOLLOWING);
          });
          assert.equal(order,true);
        }
        if(i===0){await expect(meter.getByText("No score yet")).toBeVisible();await expect(meter.getByText(/12–19|Positive/)).toHaveCount(0);}
        if(i===3){await expect(meter.getByText("Positive",{exact:true})).toBeVisible();await expect(meter.getByText(/12–19 verified/)).toBeVisible();}
        if(i===4){await expect(meter.getByText("Not enough verified feedback to show a score.")).toHaveCount(0);await expect(meter.getByText("Not enough verified feedback",{exact:true})).toBeVisible();await expect(page.getByText("Fictional company update",{exact:true})).toHaveCount(0);}
        const boxes=await Promise.all([missions.getByRole("region",{name:"Today’s focus"}).boundingBox(),meter.boundingBox()]);
        assert.ok(Math.abs(boxes[0].y-boxes[1].y)<2);
        assert.ok(boxes[0].x<boxes[1].x);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false);
        await expect(page.getByText(/Tracks submitted plans/)).not.toBeVisible();
        await missions.getByRole("button",{name:/Plan streak/}).click();
        await expect(page.getByText(/Tracks submitted plans/)).toBeVisible();
        await page.keyboard.press("Escape");
        if(i===0||i===3)await missions.screenshot({path:`/tmp/palm-compact-operations-${i===0?"mobile":"desktop"}.png`});
        const suffix=i===0?"no-score-motion.webp":i===3?"positive-still.webp":"no-score-motion.webp";
        await meter.scrollIntoViewIfNeeded();
        const arc=meter.locator("[data-satisfaction-dial]");
        await expect(arc.locator(".recharts-pie-sector")).toHaveCount(3);
        const arcAnimation=await arc.evaluate(el=>getComputedStyle(el).animationName);
        if(i===3) assert.equal(arcAnimation,"none"); else assert.match(arcAnimation,/revealArc/);
        const slices=await arc.locator(".recharts-pie-sector path").evaluateAll(paths=>paths.map(path=>path.getAttribute("fill")));
        if(i!==3) assert.deepEqual(slices,["currentColor","currentColor","currentColor"]);
        await expect.poll(()=>media.includes("/satisfaction-meter/"+suffix)).toBe(true);
        assert.ok(!media.some(p=>p.includes("model-viewer")));
        console.log("PASS compact home",i, "visible hierarchy and role state");
      } finally {await context.close();}
    }
    console.log("PASS five compact Home browser sessions");
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
