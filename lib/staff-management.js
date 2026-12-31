"use strict";

function installStaffManagement({ app, db, bcrypt, requireAdmin, authLimiter }) {
    const now = () => new Date().toISOString();
    const clean = (value, max = 200) => String(value ?? "").trim().slice(0, max);

    db.exec(`
        CREATE TABLE IF NOT EXISTS staff_profiles (
            user_id INTEGER PRIMARY KEY,
            role_title TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended')),
            profit_share_weight_bps INTEGER NOT NULL DEFAULT 0 CHECK(profit_share_weight_bps >= 0 AND profit_share_weight_bps <= 10000),
            referral_code TEXT UNIQUE,
            created_by INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS staff_tasks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            assigned_to INTEGER NOT NULL,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            due_at TEXT,
            status TEXT NOT NULL DEFAULT 'assigned' CHECK(status IN ('assigned','in_progress','submitted','completed','changes_requested')),
            bonus_ngn INTEGER NOT NULL DEFAULT 0 CHECK(bonus_ngn >= 0),
            completion_note TEXT,
            created_by INTEGER NOT NULL,
            approved_by INTEGER,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            completed_at TEXT,
            FOREIGN KEY(assigned_to) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY(created_by) REFERENCES users(id),
            FOREIGN KEY(approved_by) REFERENCES users(id)
        );
        CREATE INDEX IF NOT EXISTS idx_staff_tasks_assignee ON staff_tasks(assigned_to,status,created_at DESC);
        CREATE TABLE IF NOT EXISTS staff_reports (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            staff_user_id INTEGER NOT NULL,
            category TEXT NOT NULL,
            priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('low','normal','urgent')),
            title TEXT NOT NULL,
            description TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'submitted' CHECK(status IN ('submitted','under_review','in_progress','resolved')),
            owner_response TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY(staff_user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_staff_reports_staff ON staff_reports(staff_user_id,created_at DESC);
        CREATE TABLE IF NOT EXISTS staff_audit_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            actor_user_id INTEGER NOT NULL,
            target_user_id INTEGER,
            action TEXT NOT NULL,
            details_json TEXT NOT NULL DEFAULT '{}',
            created_at TEXT NOT NULL
        );
    `);

    const staffTaskColumns = new Set(db.prepare("PRAGMA table_info(staff_tasks)").all().map(column => column.name));
    if (!staffTaskColumns.has("category")) db.exec("ALTER TABLE staff_tasks ADD COLUMN category TEXT NOT NULL DEFAULT 'general'");
    if (!staffTaskColumns.has("proof_reference")) db.exec("ALTER TABLE staff_tasks ADD COLUMN proof_reference TEXT");
    const staffProfileColumns = new Set(db.prepare("PRAGMA table_info(staff_profiles)").all().map(column => column.name));
    const addStaffColumn = (column, definition) => { if (!staffProfileColumns.has(column)) db.exec("ALTER TABLE staff_profiles ADD COLUMN " + column + " " + definition); };
    addStaffColumn("session_version", "INTEGER NOT NULL DEFAULT 1");
    addStaffColumn("role_key", "TEXT NOT NULL DEFAULT 'operations_support'");
    addStaffColumn("account_gain_rate_bps", "INTEGER NOT NULL DEFAULT 500 CHECK(account_gain_rate_bps BETWEEN 0 AND 10000)");
    db.prepare("UPDATE staff_profiles SET role_key=CASE WHEN role_key IN ('growth_marketing','reseller_sales') THEN 'marketing_growth' ELSE 'operations_support' END, role_title=CASE WHEN role_key IN ('growth_marketing','reseller_sales') THEN 'Marketing & Growth' ELSE 'Operations & Support' END WHERE role_key NOT IN ('operations_support','marketing_growth')").run();
    addStaffColumn("commission_rate_bps", "INTEGER NOT NULL DEFAULT 0");
    addStaffColumn("commission_scope", "TEXT NOT NULL DEFAULT 'all'");
    addStaffColumn("agreement_signed_version", "INTEGER NOT NULL DEFAULT 0");
    addStaffColumn("agreement_signed_at", "TEXT");
    addStaffColumn("force_password_reset", "INTEGER NOT NULL DEFAULT 1");
    addStaffColumn("archived_at", "TEXT");

    const audit = (actor, target, action, details = {}) => {
        db.prepare(`INSERT INTO staff_audit_log(actor_user_id,target_user_id,action,details_json,created_at) VALUES(?,?,?,?,?)`)
            .run(actor, target || null, action, JSON.stringify(details), now());
    };

    const staffOnly = (req, res, next) => {
        if (!req.session?.userId) return res.status(401).json({ success:false, message:"Please sign in." });
        const user = db.prepare(`SELECT id,name,email,role FROM users WHERE id=?`).get(req.session.userId);
        const profile = user?.role === "staff"
            ? db.prepare("SELECT role_title,status,session_version,agreement_signed_version,force_password_reset,role_key,archived_at FROM staff_profiles WHERE user_id=?").get(user.id)
            : null;
        if (!user || !profile || profile.status !== "active" || profile.archived_at) {
            if (user?.role === "staff") req.session.destroy(() => {});
            return res.status(403).json({ success:false, message:"Active staff access is required." });
        }
        if (Number(req.session.staffSessionVersion || 0) !== Number(profile.session_version || 1)) {
            req.session.destroy(() => {});
            return res.status(401).json({ success:false, sessionRevoked:true, message:"Your session was revoked. Please sign in again." });
        }
        const agreement = db.prepare("SELECT version FROM staff_agreement_templates ORDER BY version DESC LIMIT 1").get();
        const agreementRequired = Boolean(agreement && Number(profile.agreement_signed_version || 0) < Number(agreement.version));
        const allowedDuringOnboarding = ["/api/staff/session","/api/staff/agreement","/api/staff/agreement/accept","/api/staff/password/complete-reset"].includes(req.path);
        if (agreementRequired && !allowedDuringOnboarding) return res.status(403).json({ success:false, agreementRequired:true, agreementVersion:agreement.version, message:"Sign the latest team agreement to unlock your dashboard." });
        if (Number(profile.force_password_reset || 0) && !allowedDuringOnboarding) return res.status(403).json({ success:false, passwordResetRequired:true, message:"Change your temporary password to continue." });
        req.staffUser = { id:user.id, name:user.name, email:user.email, roleTitle:profile.role_title, roleKey:profile.role_key, agreementRequired, agreementVersion:agreement?.version || 0, forcePasswordReset:Boolean(profile.force_password_reset) };
        next();
    };

    const activeStaff = (id) => db.prepare(`
        SELECT u.id,u.name,u.email,p.role_title,p.status,p.profit_share_weight_bps,p.referral_code,p.created_at
        FROM users u JOIN staff_profiles p ON p.user_id=u.id
        WHERE u.id=? AND u.role='staff' AND p.archived_at IS NULL
    `).get(id);

    app.post("/api/staff/login", authLimiter, async (req,res) => {
        try {
            const email = clean(req.body?.email,254).toLowerCase();
            const password = String(req.body?.password || "");
            if (!email || !password) return res.status(400).json({success:false,message:"Email and password are required."});
            const user = db.prepare("SELECT id,name,email,password_hash,role FROM users WHERE email=?").get(email);
            const profile = user?.role === "staff" ? db.prepare("SELECT status,session_version,archived_at FROM staff_profiles WHERE user_id=?").get(user.id) : null;
            const valid = Boolean(user && profile && profile.status === "active" && !profile.archived_at && await bcrypt.compare(password,user.password_hash));
            if (!valid) return res.status(401).json({success:false,message:"Invalid staff credentials or inactive account."});
            await new Promise((resolve,reject)=>req.session.regenerate(err=>err?reject(err):resolve()));
            req.session.userId=user.id;
            req.session.userRole="staff";
            req.session.staffSessionVersion=Number(profile.session_version || 1);
            await new Promise((resolve,reject)=>req.session.save(err=>err?reject(err):resolve()));
            audit(user.id,user.id,"staff_login");
            return res.json({success:true,authenticated:true,user:{id:user.id,name:user.name,email:user.email,role:"staff"}});
        } catch(error) {
            console.error("Staff login failed:",error);
            return res.status(500).json({success:false,message:"Unable to sign in."});
        }
    });

    app.get("/api/staff/session",staffOnly,(req,res)=>res.json({success:true,authenticated:true,user:req.staffUser}));

    app.post("/api/staff/logout",staffOnly,(req,res)=>{
        const id=req.staffUser.id;
        req.session.destroy(error=>{
            if(error) return res.status(500).json({success:false,message:"Unable to sign out."});
            res.clearCookie("connect.sid");
            audit(id,id,"staff_logout");
            return res.json({success:true});
        });
    });

    app.post("/api/staff/password",staffOnly,async(req,res)=>{
        try {
            const current=String(req.body?.currentPassword||"");
            const next=String(req.body?.newPassword||"");
            if(next.length<12 || next.length>200) return res.status(400).json({success:false,message:"New password must be at least 12 characters."});
            const row=db.prepare("SELECT password_hash FROM users WHERE id=?").get(req.staffUser.id);
            if(!row || !(await bcrypt.compare(current,row.password_hash))) return res.status(401).json({success:false,message:"Current password is incorrect."});
            const hash=await bcrypt.hash(next,12);
            db.prepare("UPDATE users SET password_hash=? WHERE id=?").run(hash,req.staffUser.id);
            db.prepare("UPDATE staff_profiles SET force_password_reset=0,updated_at=? WHERE user_id=?").run(now(),req.staffUser.id);
            audit(req.staffUser.id,req.staffUser.id,"staff_password_changed");
            return res.json({success:true,message:"Password updated."});
        } catch(error) {
            console.error("Staff password update failed:",error);
            return res.status(500).json({success:false,message:"Unable to update password."});
        }
    });

    app.get("/api/staff/dashboard",staffOnly,(req,res)=>{
        const tasks=db.prepare(`SELECT id,title,description,due_at,status,bonus_ngn,completion_note,proof_reference,category,created_at,updated_at FROM staff_tasks WHERE assigned_to=? ORDER BY created_at DESC LIMIT 100`).all(req.staffUser.id);
        const reports=db.prepare(`SELECT id,category,priority,title,description,status,owner_response,created_at,updated_at FROM staff_reports WHERE staff_user_id=? ORDER BY created_at DESC LIMIT 50`).all(req.staffUser.id);
        const team=db.prepare(`SELECT u.name,p.role_title AS role FROM users u JOIN staff_profiles p ON p.user_id=u.id WHERE u.role='staff' AND p.status='active' AND p.archived_at IS NULL ORDER BY u.name COLLATE NOCASE`).all();
        return res.json({
            success:true,
            user:req.staffUser,
            team,
            tasks:tasks.map(t=>({id:t.id,title:t.title,description:t.description,category:t.category||"general",dueAt:t.due_at,status:t.status,bonusNgn:Number(t.bonus_ngn),completionNote:t.completion_note,proofReference:t.proof_reference||null,createdAt:t.created_at,updatedAt:t.updated_at})),
            reports:reports.map(r=>({id:r.id,category:r.category,priority:r.priority,title:r.title,description:r.description,status:r.status,ownerResponse:r.owner_response,createdAt:r.created_at,updatedAt:r.updated_at})),
            netProfit:{status:"unavailable",message:"Net profit will appear after the store's supplier costs, payment fees, refunds and operating expenses have been reconciled."},
            earnings:{status:"not_configured",message:"Monthly profit-share and bonus rates have not yet been configured by the owner."}
        });
    });

    app.patch("/api/staff/tasks/:taskId",staffOnly,(req,res)=>{
        const id=Number(req.params.taskId);
        const status=clean(req.body?.status,30);
        if(!Number.isSafeInteger(id)||id<1||!["in_progress","submitted"].includes(status)) return res.status(400).json({success:false,message:"Invalid task update."});
        const task=db.prepare("SELECT id,status,category FROM staff_tasks WHERE id=? AND assigned_to=?").get(id,req.staffUser.id);
        const profile=db.prepare("SELECT role_key FROM staff_profiles WHERE user_id=?").get(req.staffUser.id);
        if(!task) return res.status(404).json({success:false,message:"Task not found."});
        const note=clean(req.body?.completionNote,2000);
        const proofReference=clean(req.body?.proofReference,500);
        const category=String(task.category||"general");
        const allowedByRole=profile?.role_key==="marketing_growth"?["general","growth_campaigns"]:["general","top_ups","support","account_listings","escrow_checks"];
        if(!allowedByRole.includes(category)) return res.status(403).json({success:false,message:"This task is outside your role permissions."});
        if(status==="submitted"&&note.length<10) return res.status(400).json({success:false,message:"Add at least 10 characters describing the completed work as proof."});
        if(proofReference&&!/^https:\/\//i.test(proofReference)) return res.status(400).json({success:false,message:"Proof links must use HTTPS."});
        if(status==="in_progress"&&!["assigned","changes_requested"].includes(task.status)) return res.status(409).json({success:false,message:"This task can no longer be started."});
        if(status==="submitted"&&!["in_progress","changes_requested","submitted"].includes(task.status)) return res.status(409).json({success:false,message:"Start the task before submitting proof."});
        db.prepare("UPDATE staff_tasks SET status=?,completion_note=?,proof_reference=?,updated_at=? WHERE id=? AND assigned_to=?")
            .run(status,note||null,proofReference||null,now(),id,req.staffUser.id);
        audit(req.staffUser.id,req.staffUser.id,"staff_task_updated",{taskId:id,status});
        return res.json({success:true,message:"Task updated."});
    });

    app.post("/api/staff/reports",staffOnly,(req,res)=>{
        const category=clean(req.body?.category,60);
        const priority=clean(req.body?.priority,20);
        const title=clean(req.body?.title,160);
        const description=clean(req.body?.description,5000);
        const allowed=["customer_complaint","payment","order","technical","staff_concern","other"];
        if(!allowed.includes(category)||!["low","normal","urgent"].includes(priority)||title.length<4||description.length<10) return res.status(400).json({success:false,message:"Provide a valid category, priority, title and report (at least 10 characters)."});
        const result=db.prepare(`INSERT INTO staff_reports(staff_user_id,category,priority,title,description,created_at,updated_at) VALUES(?,?,?,?,?,?,?)`)
            .run(req.staffUser.id,category,priority,title,description,now(),now());
        audit(req.staffUser.id,req.staffUser.id,"staff_report_submitted",{reportId:Number(result.lastInsertRowid),category,priority});
        return res.status(201).json({success:true,reportId:Number(result.lastInsertRowid),message:"Your report was sent to the owner."});
    });

    app.get("/api/admin/staff",requireAdmin,(req,res)=>{
        const staff=db.prepare(`
            SELECT u.id,u.name,u.email,p.role_title,p.role_key,p.status,p.profit_share_weight_bps,p.commission_rate_bps,p.commission_scope,p.account_gain_rate_bps,p.session_version,p.agreement_signed_version,p.agreement_signed_at,p.force_password_reset,p.referral_code,p.created_at,p.archived_at,
            (SELECT COUNT(*) FROM staff_tasks t WHERE t.assigned_to=u.id) AS task_count,
            (SELECT COUNT(*) FROM staff_reports r WHERE r.staff_user_id=u.id) AS report_count
            FROM users u JOIN staff_profiles p ON p.user_id=u.id
            WHERE u.role='staff' ORDER BY p.created_at DESC
        `).all();
        return res.json({success:true,staff:staff.map(s=>({id:s.id,name:s.name,email:s.email,roleTitle:s.role_title,roleKey:s.role_key,status:s.archived_at?"archived":s.status,archivedAt:s.archived_at||null,profitShareWeightBps:Number(s.profit_share_weight_bps),commissionRateBps:Number(s.commission_rate_bps||0),commissionScope:s.commission_scope||"all",accountGainRateBps:Number(s.account_gain_rate_bps??500),sessionVersion:Number(s.session_version||1),agreementSignedVersion:Number(s.agreement_signed_version||0),agreementSignedAt:s.agreement_signed_at,forcePasswordReset:Boolean(s.force_password_reset),referralCode:s.referral_code,createdAt:s.created_at,taskCount:Number(s.task_count),reportCount:Number(s.report_count)}))});
    });

    app.post("/api/admin/staff",requireAdmin,async(req,res)=>{
        try {
            const name=clean(req.body?.name,120);
            const email=clean(req.body?.email,254).toLowerCase();
            const roleTitle=clean(req.body?.roleTitle,80);
            const password=String(req.body?.temporaryPassword||"");
            const weight=Number(req.body?.profitShareWeightBps||0);
            if(name.length<2||! /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!["Operations & Support","Marketing & Growth"].includes(roleTitle)||password.length<12||password.length>200||!Number.isInteger(weight)||weight<0||weight>10000) return res.status(400).json({success:false,message:"Enter a valid name, email, role, 12+ character temporary password and profit-share weight (0–10000 basis points)."});
            if(db.prepare("SELECT id FROM users WHERE email=?").get(email)) return res.status(409).json({success:false,message:"An account already uses this email."});
            const hash=await bcrypt.hash(password,12);
            const created=now();
            const roleKey = roleTitle === "Marketing & Growth" ? "marketing_growth" : "operations_support";
            const create=db.transaction(()=>{
                const user=db.prepare("INSERT INTO users(name,email,password_hash,role,created_at,email_verified) VALUES(?,?,?,'staff',?,1)").run(name,email,hash,created);
                db.prepare("INSERT INTO staff_profiles(user_id,role_title,status,profit_share_weight_bps,role_key,created_by,created_at,updated_at) VALUES(?,?,'active',?,?,?, ?,?)")
                    .run(Number(user.lastInsertRowid),roleTitle,weight,roleKey,req.session.userId,created,created);
                audit(req.session.userId,Number(user.lastInsertRowid),"staff_created",{roleTitle,profitShareWeightBps:weight});
                return Number(user.lastInsertRowid);
            });
            const id=create();
            return res.status(201).json({success:true,staff:{id,name,email,roleTitle,status:"active",profitShareWeightBps:weight},message:"Staff account created. Share the temporary password securely and ask the employee to change it after signing in."});
        } catch(error) {
            console.error("Staff creation failed:",error);
            return res.status(500).json({success:false,message:"Unable to create staff account."});
        }
    });

    app.patch("/api/admin/staff/:staffId",requireAdmin,(req,res)=>{
        const id=Number(req.params.staffId);
        if(!Number.isSafeInteger(id)||id<1) return res.status(400).json({success:false,message:"Invalid staff ID."});
        const staff=activeStaff(id);
        if(!staff) return res.status(404).json({success:false,message:"Staff account not found."});
        const roleTitle=req.body?.roleTitle===undefined?staff.role_title:clean(req.body.roleTitle,80);
        const status=req.body?.status===undefined?staff.status:clean(req.body.status,20);
        const weight=req.body?.profitShareWeightBps===undefined?Number(staff.profit_share_weight_bps):Number(req.body.profitShareWeightBps);
        if(!["Operations & Support","Marketing & Growth"].includes(roleTitle)||!["active","suspended"].includes(status)||!Number.isInteger(weight)||weight<0||weight>10000) return res.status(400).json({success:false,message:"Invalid staff role, status or profit-share weight."});
        const roleKey = roleTitle === "Marketing & Growth" ? "marketing_growth" : "operations_support";
        const sessionChange = status !== staff.status || roleTitle !== staff.role_title;
        db.prepare("UPDATE staff_profiles SET role_title=?,role_key=?,status=?,profit_share_weight_bps=?,session_version=session_version+?,updated_at=? WHERE user_id=?")
            .run(roleTitle,roleKey,status,weight,sessionChange?1:0,now(),id);
        // Role changes and suspension invalidate every existing team session.
        audit(req.session.userId,id,"staff_profile_updated",{roleTitle,status,profitShareWeightBps:weight});
        return res.json({success:true,message:"Staff profile updated."});
    });


    app.post("/api/admin/staff/:staffId/archive",requireAdmin,(req,res)=>{
        const id=Number(req.params.staffId);
        if(!Number.isSafeInteger(id)||id<1) return res.status(400).json({success:false,message:"Invalid staff ID."});
        const profile=db.prepare("SELECT user_id,archived_at FROM staff_profiles WHERE user_id=?").get(id);
        const user=db.prepare("SELECT role FROM users WHERE id=?").get(id);
        if(!profile||!user||user.role!=="staff") return res.status(404).json({success:false,message:"Team member not found."});
        if(profile.archived_at) return res.json({success:true,message:"Team account is already archived."});
        const archivedAt=now();
        db.prepare("UPDATE staff_profiles SET archived_at=?,status='suspended',session_version=session_version+1,updated_at=? WHERE user_id=?").run(archivedAt,archivedAt,id);
        audit(req.session.userId,id,"staff_account_archived",{archivedAt});
        return res.json({success:true,message:"Team account archived. Login is disabled and all records are preserved."});
    });

    app.post("/api/admin/staff/:staffId/restore",requireAdmin,(req,res)=>{
        const id=Number(req.params.staffId);
        if(!Number.isSafeInteger(id)||id<1) return res.status(400).json({success:false,message:"Invalid staff ID."});
        const profile=db.prepare("SELECT user_id,archived_at FROM staff_profiles WHERE user_id=?").get(id);
        const user=db.prepare("SELECT role FROM users WHERE id=?").get(id);
        if(!profile||!user||user.role!=="staff") return res.status(404).json({success:false,message:"Team member not found."});
        if(!profile.archived_at) return res.json({success:true,message:"Team account is not archived."});
        const restoredAt=now();
        db.prepare("UPDATE staff_profiles SET archived_at=NULL,status='active',session_version=session_version+1,updated_at=? WHERE user_id=?").run(restoredAt,id);
        audit(req.session.userId,id,"staff_account_restored",{restoredAt});
        return res.json({success:true,message:"Team account restored. The member must sign in again."});
    });

    app.delete("/api/admin/staff/:staffId",requireAdmin,(req,res)=>{
        const id=Number(req.params.staffId);
        if(id!==3) return res.status(403).json({success:false,message:"Permanent deletion is restricted to the approved test account. Archive other team members instead."});
        const target=db.prepare("SELECT id,email,role FROM users WHERE id=?").get(id);
        if(!target||target.role!=="staff"||String(target.email).toLowerCase()!=="lancemlbb2007@gmail.com") return res.status(404).json({success:false,message:"Approved test account not found."});
        try {
            db.prepare("DELETE FROM users WHERE id=? AND role='staff'").run(id);
            audit(req.session.userId,id,"staff_test_account_deleted",{email:target.email});
            return res.json({success:true,message:"Approved test account deleted."});
        } catch(error) {
            console.error("Staff test account deletion blocked:",error);
            return res.status(409).json({success:false,message:"Linked records prevent safe permanent deletion. Archive this account instead so financial and audit history remains intact."});
        }
    });

    app.post("/api/admin/staff/:staffId/account-gain-share",requireAdmin,(req,res)=>{
        const id=Number(req.params.staffId),rate=Number(req.body?.accountGainRateBps);
        if(!Number.isSafeInteger(id)||id<1||!Number.isInteger(rate)||rate<0||rate>10000) return res.status(400).json({success:false,message:"Account gain share must be between 0% and 100%."});
        if(!db.prepare("SELECT 1 FROM staff_profiles WHERE user_id=?").get(id)) return res.status(404).json({success:false,message:"Team member not found."});
        db.prepare("UPDATE staff_profiles SET account_gain_rate_bps=?,updated_at=? WHERE user_id=?").run(rate,now(),id);
        audit(req.session.userId,id,"staff_account_gain_share_updated",{accountGainRateBps:rate});
        return res.json({success:true,message:"Account marketplace gain share saved."});
    });

    app.get("/api/admin/staff/:staffId/tasks",requireAdmin,(req,res)=>{
        const id=Number(req.params.staffId);
        if(!activeStaff(id)) return res.status(404).json({success:false,message:"Staff account not found."});
        const tasks=db.prepare("SELECT * FROM staff_tasks WHERE assigned_to=? ORDER BY created_at DESC LIMIT 200").all(id);
        return res.json({success:true,tasks});
    });

    app.post("/api/admin/staff/:staffId/tasks",requireAdmin,(req,res)=>{
        const id=Number(req.params.staffId);
        if(!activeStaff(id)) return res.status(404).json({success:false,message:"Staff account not found."});
        const title=clean(req.body?.title,160);
        const description=clean(req.body?.description,3000);
        const dueAt=clean(req.body?.dueAt,40);
        const bonus=Number(req.body?.bonusNgn||0);
        const category=clean(req.body?.category||"general",40);
        const assignee=db.prepare("SELECT role_key FROM staff_profiles WHERE user_id=? AND status='active'").get(id);
        const allowedCategories=assignee?.role_key==="marketing_growth"?["general","growth_campaigns"]:["general","top_ups","support","account_listings","escrow_checks"];
        if(title.length<4||description.length>3000||!Number.isSafeInteger(bonus)||bonus<0||bonus>100000000||!allowedCategories.includes(category)) return res.status(400).json({success:false,message:"Choose a task category allowed for this member's role and enter valid task details."});
        const result=db.prepare("INSERT INTO staff_tasks(assigned_to,title,description,due_at,bonus_ngn,category,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)")
            .run(id,title,description,dueAt||null,bonus,category,req.session.userId,now(),now());
        audit(req.session.userId,id,"staff_task_assigned",{taskId:Number(result.lastInsertRowid),title,category});
        return res.status(201).json({success:true,taskId:Number(result.lastInsertRowid),message:"Task assigned."});
    });

    app.patch("/api/admin/staff/tasks/:taskId",requireAdmin,(req,res)=>{
        const id=Number(req.params.taskId);
        const status=clean(req.body?.status,30);
        const bonus=Number(req.body?.bonusNgn||0);
        if(!Number.isSafeInteger(id)||id<1||!["assigned","in_progress","submitted","completed","changes_requested"].includes(status)||!Number.isSafeInteger(bonus)||bonus<0||bonus>100000000) return res.status(400).json({success:false,message:"Invalid task status or bonus."});
        const task=db.prepare("SELECT id,assigned_to FROM staff_tasks WHERE id=?").get(id);
        if(!task) return res.status(404).json({success:false,message:"Task not found."});
        const current=db.prepare("SELECT status,bonus_ngn FROM staff_tasks WHERE id=?").get(id);
        if (status==="completed" && current.status!=="submitted") return res.status(409).json({success:false,message:"Only submitted tasks can be approved."});
        const completedAt=status==="completed"?now():null;
        const tx=db.transaction(()=>{
            db.prepare("UPDATE staff_tasks SET status=?,bonus_ngn=?,approved_by=?,completed_at=?,updated_at=? WHERE id=?")
                .run(status,bonus,status==="completed"?req.session.userId:null,completedAt,now(),id);
            if(status==="completed") db.prepare("INSERT OR IGNORE INTO staff_bonus_ledger(task_id,staff_user_id,amount_ngn,created_by,created_at) VALUES(?,?,?,?,?)")
                .run(id,task.assigned_to,bonus,req.session.userId,now());
            audit(req.session.userId,task.assigned_to,"staff_task_reviewed",{taskId:id,status,bonusNgn:bonus});
        });
        tx();
        return res.json({success:true,message:"Task review saved."});
    });

    app.get("/api/admin/staff/reports",requireAdmin,(req,res)=>{
        const reports=db.prepare(`SELECT r.*,u.name AS staff_name,p.role_title FROM staff_reports r JOIN users u ON u.id=r.staff_user_id JOIN staff_profiles p ON p.user_id=u.id ORDER BY CASE r.priority WHEN 'urgent' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END,r.created_at DESC LIMIT 300`).all();
        return res.json({success:true,reports:reports.map(r=>({id:r.id,staffUserId:r.staff_user_id,staffName:r.staff_name,roleTitle:r.role_title,category:r.category,priority:r.priority,title:r.title,description:r.description,status:r.status,ownerResponse:r.owner_response,createdAt:r.created_at,updatedAt:r.updated_at}))});
    });

    app.patch("/api/admin/staff/reports/:reportId",requireAdmin,(req,res)=>{
        const id=Number(req.params.reportId);
        const status=clean(req.body?.status,30);
        const response=clean(req.body?.ownerResponse,5000);
        if(!Number.isSafeInteger(id)||id<1||!["submitted","under_review","in_progress","resolved"].includes(status)) return res.status(400).json({success:false,message:"Invalid report update."});
        const report=db.prepare("SELECT id,staff_user_id FROM staff_reports WHERE id=?").get(id);
        if(!report) return res.status(404).json({success:false,message:"Report not found."});
        db.prepare("UPDATE staff_reports SET status=?,owner_response=?,updated_at=? WHERE id=?").run(status,response||null,now(),id);
        audit(req.session.userId,report.staff_user_id,"staff_report_reviewed",{reportId:id,status});
        return res.json({success:true,message:"Report updated."});
    });
}

module.exports = { installStaffManagement };
