package service

import (
	"time"

	// 保留内嵌时区库，最小镜像也能加载 Asia/Shanghai。
	_ "time/tzdata"
)

var shanghaiLocation = func() *time.Location {
	loc, err := time.LoadLocation("Asia/Shanghai")
	if err != nil {
		return time.Local
	}
	return loc
}()

// shanghaiLoc 返回园所业务时区。任务起止、周期区间、签到日期等业务日期
// 一律按 Asia/Shanghai 计算。
func shanghaiLoc() *time.Location {
	return shanghaiLocation
}

func init() {
	// MySQL DSN 用 loc=Local，驱动按 time.Local 读写 DATE/DATETIME。
	// 若容器使用 UTC，北京时间零点写入 DATE 列时会落到前一天。
	// 必须在任何 sql.Open 之前对齐进程时区和业务时区。
	time.Local = shanghaiLocation
}
