//go:build !demo

package app

import (
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func registerDemo(*gin.Engine, *gin.RouterGroup, *gorm.DB) {}

func validateDemoTarget(*gorm.DB) error { return nil }
