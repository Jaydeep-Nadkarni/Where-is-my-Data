"""Deliberately simple seed app (standard library only). Run: python3 app.py  ->  http://localhost:8000
It has NO consent checks and NO erasure logic. That is your job."""
import sqlite3, json, os, time
import wimd_hook  # Where is my Data? hook: consent checks + access telemetry. No-op unless WIMD_ENABLED=1.
from http.server import BaseHTTPRequestHandler, HTTPServer
HERE=os.path.dirname(os.path.abspath(__file__)); DB=os.path.join(HERE,"shop.db")
def q(sql,a=()):
    c=sqlite3.connect(DB); c.row_factory=sqlite3.Row; r=[dict(x) for x in c.execute(sql,a)]; c.close(); return r
def log(f,line): open(os.path.join(HERE,"logs",f),"a").write(time.strftime("%Y-%m-%d %H:%M:%S ")+line+"\n")
class H(BaseHTTPRequestHandler):
    def out(self,code,obj): b=json.dumps(obj,indent=1).encode(); self.send_response(code); self.send_header("Content-Type","application/json"); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        p=self.path.split("?")[0].strip("/").split("/")
        if p[:2]==["api","users"] and len(p)==3:
            r=q("SELECT * FROM users WHERE id=?",(p[2],)); log("access.log","admin=staff_1 GET /api/users/%s rows=%d"%(p[2],len(r))); wimd_hook.emit("seed.user_read",{"subject_ref":p[2],"rows":len(r),"columns":list(r[0].keys()) if r else []},"staff_1"); return self.out(200,r[0] if r else {})
        if p[:2]==["api","orders"] and len(p)==3:
            r=q("SELECT * FROM orders WHERE user_id=?",(p[2],)); wimd_hook.emit("seed.orders_read",{"subject_ref":p[2],"rows":len(r),"record_ids":[x["id"] for x in r]}); return self.out(200,r)
        if p==["api","admin","export"]:
            t=(self.path.split("table=")+["users"])[1].split("&")[0]
            if t not in("users","orders","tickets"): return self.out(400,{"error":"table"})
            r=q("SELECT * FROM %s"%t); log("access.log","admin=staff_9 GET /api/admin/export?table=%s rows=%d"%(t,len(r))); wimd_hook.emit("seed.admin_export",{"table":t,"rows":len(r),"columns":list(r[0].keys()) if r else [],"record_ids":[x["id"] for x in r]},"staff_9"); return self.out(200,r)
        self.out(404,{"error":"not found"})
    def do_POST(self):
        p=self.path.strip("/").split("/")
        if p[:3]==["api","marketing","send"] and len(p)==4:   # the action consent must be able to block
            r=q("SELECT * FROM users WHERE id=?",(p[3],))
            if not r: return self.out(404,{})
            ok,why=wimd_hook.check_consent(p[3],"marketing",["phone","name"],"marketing_sms_send")
            if not ok: wimd_hook.emit("seed.marketing_blocked",{"subject_ref":p[3],"reason":why}); return self.out(403,{"error":"consent_required","purpose":"marketing","reason":why})
            log("app.log","INFO marketing_sms_sent user=%s name=%s phone=%s"%(p[3],r[0]["name"],r[0]["phone"])); wimd_hook.emit("seed.marketing_sent",{"subject_ref":p[3]}); return self.out(200,{"sent_to":r[0]["phone"],"message":"Festive offer for you!"})
        self.out(404,{"error":"not found"})
    def log_message(self,*a): pass
if __name__=="__main__":
    port=int(os.environ.get("SEED_PORT","8000"))  # default unchanged; override lets tests run on a free port
    print("Seed app on http://localhost:%d"%port); HTTPServer((os.environ.get("SEED_HOST","0.0.0.0"),port),H).serve_forever()
