package service

import "gorm.io/gorm"

// eligibleMessageStudents 在按家长去重前限定普通站内消息的候选幼儿。
// 调用方用 st 关联本园幼儿。园方后台也会发布消息，须按园所通道判断。
// 专属园的待入学和毕业留存资格只用于班级相册，不包含普通消息。
func eligibleMessageStudents(q *gorm.DB) *gorm.DB {
	return q.Joins(`INNER JOIN kindergartens AS msg_kg
		ON msg_kg.id = st.kindergarten_id AND msg_kg.deleted_at IS NULL
		AND (BINARY msg_kg.app_channel = 'shared' OR (BINARY msg_kg.app_channel = 'dedicated'
			AND st.status = 1 AND EXISTS (
				SELECT 1 FROM classes mc WHERE mc.id = st.class_id
				AND mc.kindergarten_id = st.kindergarten_id AND mc.status = 1 AND mc.deleted_at IS NULL
			)))`).
		Where("st.deleted_at IS NULL")
}
