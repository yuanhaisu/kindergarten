//go:build wireinject
// +build wireinject

package app

import (
	"github.com/gin-gonic/gin"
	"github.com/google/wire"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/config"
	handler "kindergarten-server/internal/handler/http"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/rbac"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	ossx "kindergarten-server/internal/storage/oss"
)

func InjectEngine(cfg *config.Config) (*gin.Engine, error) {
	wire.Build(
		ProvideGorm,
		ProvideRedis,
		ProvideWeChatClient,
		ProvidePairService,
		wire.Bind(new(repository.NoticeGuard), new(*service.PairService)),
		ProvideJWTSecret,
		ProvidePlatformJWTSecret,
		ProvideAccessTTL,
		ProvideRefreshTTL,
		ProvideCasbinConfig,
		ProvideOSSStorage,
		ProvideLogoSigner,
		ProvideFaceConfig,
		ProvideFaceProvider,
		rbac.NewEnforcer,
		repository.Set,
		// service 层为了可测试性把依赖声明成接口，Wire 不会自动把具体类型
		// 匹配上去 —— 缺了这些 Bind 会报 "no provider found for <iface>"。
		wire.Bind(new(service.ClassRepository), new(*repository.ClassRepo)),
		wire.Bind(new(service.GrowthRepository), new(*repository.GrowthRepo)),
		wire.Bind(new(service.OpLogger), new(*repository.OperationLogRepo)),
		wire.Bind(new(service.TeacherLookup), new(*repository.UserRoleRepo)),
		wire.Bind(new(service.FileRepository), new(*repository.FileRepo)),
		wire.Bind(new(service.FileObjectStore), new(*ossx.Storage)),
		// face.Provider 由 ProvideFaceProvider 直接返回接口，无需 Bind
		// NewRouter 的细闸中间件按接口收依赖（middleware.PermissionResolver）
		wire.Bind(new(middleware.PermissionResolver), new(*service.AdminAuthzService)),
		wire.Bind(new(service.ModuleAuthorizer), new(*service.EntitlementService)),
		wire.Bind(new(service.ModuleAccessResolver), new(*service.EntitlementService)),
		wire.Bind(new(service.KindergartenStatusChecker), new(*service.KindergartenStatusService)),
		// 微信开放能力接缝：生产实现是 *auth.WeChatClient，测试注入替身。
		wire.Bind(new(service.WeChatAPI), new(*auth.WeChatClient)),
		// 平台审计写入接缝：订单/套餐/分销服务按接口收依赖，
		// 生产实现就是 PlatformLogRepo（PlatformService 经 ProvidePlatformService 直取具体类型）。
		wire.Bind(new(service.PlatformAuditWriter), new(*repository.PlatformLogRepo)),
		// 客户端注册表（#163）按接口收仓储，生产实现是 *repository.ClientRepo
		wire.Bind(new(service.ClientRepository), new(*repository.ClientRepo)),
		ProvideTrustedProxies,
		ProvideAuthService,
		ProvideTenantEpochStore,
		ProvidePlatformService,
		ProvideBillingEnforceModules,
		ProvideEntitlementService,
		// 定时通知发布 worker：显式依赖到 AppHandler 装配，启动见 NewAppHandlerWithBackgroundWorkers
		ProvideNoticeScheduler,
		service.Set,
		handler.Set,
		NewAppHandlerWithBackgroundWorkers,
		NewRouter,
	)
	return nil, nil
}
