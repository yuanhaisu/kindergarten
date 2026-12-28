//go:build !demo

package app

import (
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"kindergarten-server/internal/config"
)

const localDemoBuild = false

func validateLocalRuntime(*config.Config) error { return nil }

func registerDemo(*gin.Engine, *gin.RouterGroup, *gorm.DB) {}

func validateDemoTarget(*gorm.DB, *config.Config) error { return nil }
