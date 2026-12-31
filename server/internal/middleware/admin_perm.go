package middleware

import (
	"context"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"kindergarten-server/internal/service"
	"kindergarten-server/pkg/log"
	"kindergarten-server/pkg/response"
)

// PermissionResolver 解析管理端账号权限码（由 service.AdminAuthzService 实现）。
// 接口声明在消费方，便于中间件单测注入桩。
type PermissionResolver interface {
	ResolveAdminCodes(ctx context.Context, kindergartenID, userID uint64) ([]string, bool, error)
}

// adminRoutePermission 管理端「路由 → 权限码」登记表。
// 权威定义见 openspec/changes/wire-admin-permissions/design.md D7；
// 未登记的已注册管理端路由在运行期一律拒绝，且启动自检会使其启动失败（design D1）。
//
// 约定：查看类用查看码；写操作用对应 manage/audit/export 码；
// 无独立码的资源组沿用其查看码（leaves→attendance:view、health→dashboard:view，
// 属已登记的近似处理，待权限码补全后收紧）。
var adminRoutePermission = map[string]string{
	// billing —— 园所端「我的套餐」只读
	"GET /api/v1/admin/billing/subscription": "system:kindergarten",

	// dashboard —— 看板全部只读
	"GET /api/v1/admin/dashboard/leave-reasons":    "attendance:view",
	"GET /api/v1/admin/dashboard/notice-read-rate": "notice:view",
	"GET /api/v1/admin/dashboard/overview":         "dashboard:view",
	"GET /api/v1/admin/dashboard/attendance-trend": "dashboard:view",
	"GET /api/v1/admin/dashboard/class-ranking":    "dashboard:view",
	"GET /api/v1/admin/dashboard/growth-stats":     "dashboard:view",

	// classes —— 班级与学籍共码
	"GET /api/v1/admin/classes":             "student:view",
	"POST /api/v1/admin/classes":            "student:manage",
	"GET /api/v1/admin/classes/:id":         "student:view",
	"PUT /api/v1/admin/classes/:id":         "student:manage",
	"DELETE /api/v1/admin/classes/:id":      "student:manage",
	"POST /api/v1/admin/classes/:id/adjust": "student:manage",
	// 班级星星罐属于亲子任务配置，不复用 student:*。
	"GET /api/v1/admin/classes/:id/star-jar": "task:view",
	"PUT /api/v1/admin/classes/:id/star-jar": "task:manage",

	// students
	"GET /api/v1/admin/students":            "student:view",
	"POST /api/v1/admin/students":           "student:manage",
	"POST /api/v1/admin/students/import":    "student:import",
	"GET /api/v1/admin/students/export":     "student:export",
	"GET /api/v1/admin/students/:id":        "student:view",
	"PUT /api/v1/admin/students/:id":        "student:manage",
	"DELETE /api/v1/admin/students/:id":     "student:manage",
	"PUT /api/v1/admin/students/:id/status": "student:manage",
	// 人脸底库（照片点名）：查看用学生查看码，录入/重试/移除用学生管理码
	"GET /api/v1/admin/students/:id/faces":            "student:view",
	"POST /api/v1/admin/students/:id/faces":           "student:manage",
	"POST /api/v1/admin/students/:id/faces/retry":     "student:manage",
	"DELETE /api/v1/admin/students/:id/faces/:faceId": "student:manage",

	// teachers
	"GET /api/v1/admin/teachers":                                "teacher:view",
	"POST /api/v1/admin/teachers":                               "teacher:manage",
	"GET /api/v1/admin/teachers/:id":                            "teacher:view",
	"PUT /api/v1/admin/teachers/:id":                            "teacher:manage",
	"DELETE /api/v1/admin/teachers/:id":                         "teacher:manage",
	"PUT /api/v1/admin/teachers/:id/status":                     "teacher:manage",
	"GET /api/v1/admin/teachers/:id/invitation":                 "teacher:manage",
	"POST /api/v1/admin/teachers/:id/invitation":                "teacher:manage",
	"GET /api/v1/admin/teachers/:id/invitation/qrcode":          "teacher:manage",
	"GET /api/v1/admin/teachers/:id/support":                    "teacher:manage",
	"DELETE /api/v1/admin/teachers/:id/identities/:identity_id": "teacher:manage",
	"POST /api/v1/admin/teachers/:id/contact/confirm":           "teacher:manage",

	// parents
	"GET /api/v1/admin/parents":                       "parent:view",
	"POST /api/v1/admin/parents":                      "parent:manage",
	"GET /api/v1/admin/parents/:id":                   "parent:view",
	"PUT /api/v1/admin/parents/:id":                   "parent:manage",
	"PUT /api/v1/admin/parents/:id/status":            "parent:manage",
	"POST /api/v1/admin/parents/:id/student-bindings": "parent:manage",
	// 身份支持（#172）：解绑客户端身份属于账号管理写操作。
	"DELETE /api/v1/admin/parents/:id/identities/:identity_id": "parent:manage",
	// 身份支持（#172）：支持视图读取与手机号更正同属家长账号管理。
	"GET /api/v1/admin/parents/:id/support":          "parent:manage",
	"PUT /api/v1/admin/parents/:id/phone":            "parent:manage",
	"POST /api/v1/admin/parents/:id/contact/confirm": "parent:manage",

	// settings / kindergarten —— 园所配置
	"GET /api/v1/admin/settings":                   "system:kindergarten",
	"PUT /api/v1/admin/settings":                   "system:kindergarten",
	"GET /api/v1/admin/settings/academic-years":    "system:kindergarten",
	"POST /api/v1/admin/settings/academic-years":   "system:kindergarten",
	"GET /api/v1/admin/kindergarten/miniapps":      "system:kindergarten",
	"GET /api/v1/admin/kindergarten/info":          "system:kindergarten",
	"PUT /api/v1/admin/kindergarten/info":          "system:kindergarten",
	"GET /api/v1/admin/kindergarten/parent-qrcode": "system:kindergarten",

	// admins
	"GET /api/v1/admin/admins":                    "admin:view",
	"POST /api/v1/admin/admins":                   "admin:manage",
	"PUT /api/v1/admin/admins/:id":                "admin:manage",
	"PUT /api/v1/admin/admins/:id/reset-password": "admin:manage",
	"DELETE /api/v1/admin/admins/:id":             "admin:manage",

	// roles / permissions
	"GET /api/v1/admin/roles":        "admin:role",
	"POST /api/v1/admin/roles":       "admin:role",
	"PUT /api/v1/admin/roles/:id":    "admin:role",
	"DELETE /api/v1/admin/roles/:id": "admin:role",
	"GET /api/v1/admin/permissions":  "admin:role",

	// attendance
	"POST /api/v1/admin/attendance/resolutions": "attendance:resolve",
	"GET /api/v1/admin/attendance/overview":     "attendance:view",
	"GET /api/v1/admin/attendance/records":      "attendance:view",
	"GET /api/v1/admin/attendance/report":       "attendance:export",

	// leaves —— 请假无独立码，与出勤共码（proposal 阻塞项）
	"GET /api/v1/admin/leaves":           "attendance:view",
	"GET /api/v1/admin/leaves/stats":     "attendance:view",
	"PUT /api/v1/admin/leaves/:id/audit": "attendance:view",

	// pickup
	"GET /api/v1/admin/pickup/overview":                     "pickup:view",
	"GET /api/v1/admin/pickup/records":                      "pickup:view",
	"GET /api/v1/admin/pickup/abnormal":                     "pickup:view",
	"GET /api/v1/admin/pickup/authorized-persons":           "pickup:view",
	"PUT /api/v1/admin/pickup/authorized-persons/:id/audit": "pickup:manage",
	"GET /api/v1/admin/pickup/overdue":                      "pickup:view",
	"GET /api/v1/admin/pickup/overdue/count":                "pickup:view",
	"POST /api/v1/admin/pickup/overdue/notify":              "pickup:manage",

	// growth
	"GET /api/v1/admin/growth/stats":          "growth:view",
	"GET /api/v1/admin/growth/logs":           "growth:view",
	"GET /api/v1/admin/growth/logs/:id":       "growth:view",
	"DELETE /api/v1/admin/growth/logs/:id":    "growth:manage",
	"PUT /api/v1/admin/growth/logs/:id/audit": "growth:audit",

	// albums —— 园长只读与下架；相册内容归在成长记录权限域，不新增 album:* 码。
	"GET /api/v1/admin/albums":                "growth:view",
	"GET /api/v1/admin/albums/:id":            "growth:view",
	"POST /api/v1/admin/albums/:id/unpublish": "growth:manage",

	// tasks
	"GET /api/v1/admin/tasks":        "task:view",
	"GET /api/v1/admin/tasks/stats":  "task:view",
	"POST /api/v1/admin/tasks":       "task:manage",
	"GET /api/v1/admin/tasks/:id":    "task:view",
	"PUT /api/v1/admin/tasks/:id":    "task:manage",
	"DELETE /api/v1/admin/tasks/:id": "task:manage",
	// 管理端撤回公开内容：静态段 checkins 优先于 :id 匹配，不会与上面的任务详情路由冲突。
	"PUT /api/v1/admin/tasks/checkins/:checkin_id/public": "task:manage",
	// 7.3 查看公开内容：只读，复用任务查看码；撤回仍需 task:manage。
	"GET /api/v1/admin/tasks/:id/checkins": "task:view",

	// 多班活动（design D12）：创建/批量编辑/整组删除都是写操作。
	"GET /api/v1/admin/task-activities/:activity_id/edit": "task:view",
	"POST /api/v1/admin/task-activities":                  "task:manage",
	"PUT /api/v1/admin/task-activities/:activity_id":      "task:manage",
	"DELETE /api/v1/admin/task-activities/:activity_id":   "task:manage",

	// points
	"GET /api/v1/admin/points/overview": "points:view",
	"GET /api/v1/admin/points/records":  "points:view",
	"POST /api/v1/admin/points/adjust":  "points:manage",
	"GET /api/v1/admin/points/rules":    "points:view",
	"PUT /api/v1/admin/points/rules":    "points:manage",

	// achievements
	"GET /api/v1/admin/achievements":        "achievement:view",
	"POST /api/v1/admin/achievements":       "achievement:manage",
	"PUT /api/v1/admin/achievements/:id":    "achievement:manage",
	"DELETE /api/v1/admin/achievements/:id": "achievement:manage",

	// notices
	"GET /api/v1/admin/notices":           "notice:view",
	"POST /api/v1/admin/notices":          "notice:manage",
	"PUT /api/v1/admin/notices/:id/audit": "notice:audit",
	"GET /api/v1/admin/notices/:id":       "notice:view",
	"PUT /api/v1/admin/notices/:id":       "notice:manage",
	"DELETE /api/v1/admin/notices/:id":    "notice:manage",

	// announcements
	"GET /api/v1/admin/announcements":         "announcement:view",
	"POST /api/v1/admin/announcements":        "announcement:manage",
	"PUT /api/v1/admin/announcements/:id/top": "announcement:manage",
	"GET /api/v1/admin/announcements/:id":     "announcement:view",
	"PUT /api/v1/admin/announcements/:id":     "announcement:manage",
	"DELETE /api/v1/admin/announcements/:id":  "announcement:manage",

	// audit
	"GET /api/v1/admin/audit/list":  "audit:view",
	"GET /api/v1/admin/audit/stats": "audit:view",
	"PUT /api/v1/admin/audit/:id":   "audit:manage",

	// export —— 共享端点按导出功能总码；growth 无专用导出码（design D7 备注）
	"POST /api/v1/admin/export/attendance":      "attendance:export",
	"POST /api/v1/admin/export/students":        "student:export",
	"POST /api/v1/admin/export/growth":          "growth:view",
	"GET /api/v1/admin/export/download/:taskId": "attendance:export",
	"GET /api/v1/admin/export/:taskId":          "attendance:export",

	// logs / health
	"GET /api/v1/admin/logs":         "system:log",
	"GET /api/v1/admin/health/stats": "dashboard:view",

	// dicts
	"GET /api/v1/admin/dicts/types":            "system:kindergarten",
	"POST /api/v1/admin/dicts/types":           "system:kindergarten",
	"PUT /api/v1/admin/dicts/types/:id":        "system:kindergarten",
	"DELETE /api/v1/admin/dicts/types/:id":     "system:kindergarten",
	"GET /api/v1/admin/dicts/types/:id/items":  "system:kindergarten",
	"POST /api/v1/admin/dicts/types/:id/items": "system:kindergarten",
	"PUT /api/v1/admin/dicts/items/sort":       "system:kindergarten",
	"PUT /api/v1/admin/dicts/items/:id":        "system:kindergarten",
	"DELETE /api/v1/admin/dicts/items/:id":     "system:kindergarten",

	// calendar —— 园级日历（园级事件；发布者=园长角色；医生走 /doctor 路由不经本表）
	"GET /api/v1/admin/calendar/events":        "calendar:view",
	"POST /api/v1/admin/calendar/events":       "calendar:manage",
	"PUT /api/v1/admin/calendar/events/:id":    "calendar:manage",
	"DELETE /api/v1/admin/calendar/events/:id": "calendar:manage",

	// timetable —— 课表维护与同步
	"GET /api/v1/admin/timetable/templates/:grade":  "timetable:view",
	"PUT /api/v1/admin/timetable/templates/:grade":  "timetable:manage",
	"GET /api/v1/admin/timetable/classes/:class_id": "timetable:view",
	"PUT /api/v1/admin/timetable/classes/:class_id": "timetable:manage",
	"GET /api/v1/admin/timetable/setting":           "timetable:view",
	"PUT /api/v1/admin/timetable/setting":           "timetable:manage",
	"POST /api/v1/admin/timetable/sync":             "timetable:manage",

	// diet —— 基本参数集体对象（DGO-S3b）、食物库（AQR-S3）、菜谱库（AQR-S4）与
	// 周食谱/模板（AQR-S6）。本表是 fail-closed，漏登记会让服务启动失败。
	// 旧的 /diet/config 单例端点已移除，不再登记。
	"GET /api/v1/admin/diet/group-objects":     "diet:view",
	"POST /api/v1/admin/diet/group-objects":    "diet:manage",
	"GET /api/v1/admin/diet/group-objects/:id": "diet:view",
	"PUT /api/v1/admin/diet/group-objects/:id": "diet:manage",

	// 基本参数选项（DGO-S7）：学年与就餐班级的自读接口，只有 diet 权限的角色即可加载。
	"GET /api/v1/admin/diet/academic-years": "diet:view",
	"GET /api/v1/admin/diet/classes":        "diet:view",

	// 食物库：查看（分类/列表/详情/候选）用 diet:view，所有写操作 diet:manage。
	"GET /api/v1/admin/diet/food-categories":              "diet:view",
	"GET /api/v1/admin/diet/foods":                        "diet:view",
	"POST /api/v1/admin/diet/foods":                       "diet:manage",
	"GET /api/v1/admin/diet/foods/:id":                    "diet:view",
	"PUT /api/v1/admin/diet/foods/:id":                    "diet:manage",
	"DELETE /api/v1/admin/diet/foods/:id":                 "diet:manage",
	"POST /api/v1/admin/diet/foods/batch-delete":          "diet:manage",
	"GET /api/v1/admin/diet/foods/:id/replace-candidates": "diet:view",

	// 菜谱库：列表/详情/联想用 diet:view；保存/改名改配方/删除/合并用 diet:manage。
	"GET /api/v1/admin/diet/recipes":         "diet:view",
	"POST /api/v1/admin/diet/recipes":        "diet:manage",
	"GET /api/v1/admin/diet/recipes/suggest": "diet:view",
	"POST /api/v1/admin/diet/recipes/merge":  "diet:manage",
	"GET /api/v1/admin/diet/recipes/:id":     "diet:view",
	"PUT /api/v1/admin/diet/recipes/:id":     "diet:manage",
	"DELETE /api/v1/admin/diet/recipes/:id":  "diet:manage",

	// 周食谱：列表/详情/模板只读用 diet:view；新建/整单保存/清空/删除用 diet:manage。
	"GET /api/v1/admin/diet/plans":            "diet:view",
	"POST /api/v1/admin/diet/plans":           "diet:manage",
	"GET /api/v1/admin/diet/plans/:id":        "diet:view",
	"PUT /api/v1/admin/diet/plans/:id":        "diet:manage",
	"DELETE /api/v1/admin/diet/plans/:id":     "diet:manage",
	"POST /api/v1/admin/diet/plans/:id/clear": "diet:manage",
	"GET /api/v1/admin/diet/templates":        "diet:view",
	"GET /api/v1/admin/diet/templates/:id":    "diet:view",

	// 营养分析（AQR-S7）：查看报表用 diet:view，导出 Excel 用 diet:export。
	"GET /api/v1/admin/diet/plans/:id/analysis":        "diet:view",
	"GET /api/v1/admin/diet/plans/:id/analysis/export": "diet:export",
}

const teacherManagementKey = "admin.teacher.manage"
const parentManagementKey = "admin.parent.manage"
const dualManagementKey = "admin.parent.and.teacher.manage"
const parentStudentBindingKey = "admin.parent.student.binding"

// Only a parent manager with student access may create a new guardian link.
func CanAddParentStudentBinding(c *gin.Context) bool { return c.GetBool(parentStudentBindingKey) }

// CanManageBothRoles is derived solely from the logged-in operator's
// permission snapshot, never from a role or boolean in the request.
func CanManageBothRoles(c *gin.Context) bool { return c.GetBool(dualManagementKey) }

// CanManageTeacher uses the same permission snapshot as the route check.
// Missing permission context never grants access to private profile fields.
func CanManageTeacher(c *gin.Context) bool {
	return c.GetBool(teacherManagementKey)
}

func CanManageParent(c *gin.Context) bool {
	return c.GetBool(parentManagementKey)
}

// RequirePermission 按登记表强制管理端接口权限，挂在 adminG 组上（AuthJWT/CasbinRBAC 之后）。
// 缺码 403；登记表缺项一律拒绝并留痕（fail-closed）。
func RequirePermission(resolver PermissionResolver) gin.HandlerFunc {
	return func(c *gin.Context) {
		if resolver == nil {
			// 未接线（如单测直接构造 router）时不拦截，与 CasbinRBAC 的 nil 语义一致
			c.Next()
			return
		}
		claims := GetClaims(c)
		if claims == nil {
			// 认证由 AuthJWT 负责；挂载位置正确时不会走到这里，拒绝兜底
			response.ErrUnauthorized(c, "未认证")
			c.Abort()
			return
		}
		key := c.Request.Method + " " + c.FullPath()
		code, registered := adminRoutePermission[key]
		if !registered {
			log.L(c.Request.Context()).Error("admin permission registry gap", "route", key)
			response.ErrForbidden(c, "该接口未登记权限，已拒绝")
			c.Abort()
			return
		}
		uid, err := strconv.ParseUint(claims.UserID, 10, 64)
		if err != nil || uid == 0 {
			response.ErrUnauthorized(c, "未认证")
			c.Abort()
			return
		}
		codes, wildcard, err := resolver.ResolveAdminCodes(c.Request.Context(), claims.KindergartenID, uid)
		if err != nil {
			// 不了静默：解析失败按 500 处理，绝不按“无权限”吞掉
			log.L(c.Request.Context()).Error("admin permission resolve failed", "err", err, "route", key)
			response.ErrInternal(c, "权限校验失败")
			c.Abort()
			return
		}
		if wildcard || codeIn(codes, code) {
			service.RequireMediaPermission(c.Request.Context(), code)
			if code == "teacher:manage" || code == "parent:manage" {
				c.Set(dualManagementKey, wildcard || (codeIn(codes, "teacher:manage") && codeIn(codes, "parent:manage")))
			}
			if code == "teacher:view" || code == "teacher:manage" {
				c.Set(teacherManagementKey, wildcard || codeIn(codes, "teacher:manage"))
			}
			if code == "parent:view" || code == "parent:manage" {
				c.Set(parentManagementKey, wildcard || codeIn(codes, "parent:manage"))
			}
			if code == "parent:manage" {
				c.Set(parentStudentBindingKey, wildcard || codeIn(codes, "student:view"))
			}
			c.Next()
			return
		}
		response.ErrForbidden(c, "无权限访问该资源")
		c.Abort()
	}
}

func codeIn(codes []string, code string) bool {
	for _, c := range codes {
		if strings.TrimSpace(c) == code {
			return true
		}
	}
	return false
}

// AdminPermissionGaps 返回已注册管理端路由中未登记权限码的 "METHOD path" 列表，
// 供启动自检使用（design D1）：返回非空即启动失败。
func AdminPermissionGaps(routes []gin.RouteInfo) []string {
	return adminPermissionGaps(routes, adminRoutePermission)
}

func adminPermissionGaps(routes []gin.RouteInfo, table map[string]string) []string {
	var gaps []string
	for _, rt := range routes {
		if rt.Path != "/api/v1/admin" && !strings.HasPrefix(rt.Path, "/api/v1/admin/") {
			continue
		}
		key := rt.Method + " " + rt.Path
		if _, ok := table[key]; !ok {
			gaps = append(gaps, key)
		}
	}
	return gaps
}
