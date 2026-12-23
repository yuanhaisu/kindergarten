package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/service"
)

type uploadRecordingStore struct {
	puts int
}

func (s *uploadRecordingStore) PutObject(_ string, _ io.Reader, _ string) error {
	s.puts++
	return nil
}

type uploadRecordingRepo struct {
	files []domain.File
}

func (r *uploadRecordingRepo) Create(_ context.Context, file *domain.File) error {
	file.ID = uint64(len(r.files) + 1)
	r.files = append(r.files, *file)
	return nil
}

type uploadModuleDecisionCall struct {
	kindergartenID uint64
	module         string
	isWrite        bool
}

type uploadRecordingAuthorizer struct {
	decision service.ModuleDecision
	err      error
	calls    []uploadModuleDecisionCall
}

func (a *uploadRecordingAuthorizer) Decide(_ context.Context, kindergartenID uint64, module string, isWrite bool) (service.ModuleDecision, error) {
	a.calls = append(a.calls, uploadModuleDecisionCall{kindergartenID: kindergartenID, module: module, isWrite: isWrite})
	return a.decision, a.err
}

func newUploadTestEngine(authorizer service.ModuleAuthorizer) (*gin.Engine, *uploadRecordingStore, *uploadRecordingRepo) {
	gin.SetMode(gin.TestMode)
	store := &uploadRecordingStore{}
	repo := &uploadRecordingRepo{}
	h := &Handler{fileSvc: service.NewFileService(repo, store, authorizer)}
	engine := gin.New()
	engine.Use(func(c *gin.Context) {
		c.Set(middleware.CtxClaimsKey, &auth.AccessClaims{
			UserID:         "42",
			Roles:          []string{"teacher"},
			KindergartenID: 7,
		})
		c.Next()
	})
	engine.POST("/common/upload", h.Upload)
	engine.POST("/common/upload/batch", h.BatchUpload)
	return engine, store, repo
}

func newUploadRequest(t *testing.T, path, bizType string, filenames ...string) *http.Request {
	t.Helper()
	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	require.NoError(t, writer.WriteField("biz_type", bizType))
	field := "file"
	if path == "/common/upload/batch" {
		field = "files[]"
	}
	for _, filename := range filenames {
		part, err := writer.CreateFormFile(field, filename)
		require.NoError(t, err)
		_, err = part.Write([]byte("upload-test-content"))
		require.NoError(t, err)
	}
	require.NoError(t, writer.Close())
	req := httptest.NewRequest(http.MethodPost, path, body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	return req
}

func assertUploadEnvelope(t *testing.T, recorder *httptest.ResponseRecorder, httpStatus, code int) {
	t.Helper()
	require.Equal(t, httpStatus, recorder.Code, recorder.Body.String())
	var envelope struct {
		Code int `json:"code"`
	}
	require.NoError(t, json.Unmarshal(recorder.Body.Bytes(), &envelope))
	assert.Equal(t, code, envelope.Code, recorder.Body.String())
}

// TC-NEW-ENT-0035：premium 素材上传必须在 OSS 与 files 写入前按 biz_type 做写授权。
func TestCommonUploadRejectsPremiumBizTypesBeforeStorage(t *testing.T) {
	for _, bizType := range []string{"growth", "album", "diet", "growth_report"} {
		for _, reason := range []string{"expired_read_only", "not_purchased"} {
			t.Run(bizType+"/"+reason, func(t *testing.T) {
				authorizer := &uploadRecordingAuthorizer{decision: service.ModuleDecision{Allowed: false, Reason: reason}}
				engine, store, repo := newUploadTestEngine(authorizer)

				recorder := httptest.NewRecorder()
				engine.ServeHTTP(recorder, newUploadRequest(t, "/common/upload", bizType, "photo.jpg"))

				assertUploadEnvelope(t, recorder, http.StatusForbidden, 40300)
				assert.Zero(t, store.puts, "拒绝时不得写 OSS")
				assert.Empty(t, repo.files, "拒绝时不得写 files")
				require.Len(t, authorizer.calls, 1)
				assert.Equal(t, uploadModuleDecisionCall{kindergartenID: 7, module: bizType, isWrite: true}, authorizer.calls[0])
			})
		}
	}
}

func TestCommonBatchUploadRejectsPremiumBeforeAnyStorage(t *testing.T) {
	authorizer := &uploadRecordingAuthorizer{decision: service.ModuleDecision{Allowed: false, Reason: "expired_read_only"}}
	engine, store, repo := newUploadTestEngine(authorizer)

	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, newUploadRequest(t, "/common/upload/batch", "growth", "one.jpg", "two.jpg"))

	assertUploadEnvelope(t, recorder, http.StatusForbidden, 40300)
	assert.Zero(t, store.puts, "批量拒绝时不得写 OSS")
	assert.Empty(t, repo.files, "批量拒绝时不得写 files")
	require.Len(t, authorizer.calls, 1, "批量上传只做一次写授权预检")
	assert.Equal(t, "growth", authorizer.calls[0].module)
	assert.True(t, authorizer.calls[0].isWrite)
}

func TestCommonUploadAllowsBaseBizTypesWithoutEntitlementLookup(t *testing.T) {
	for _, bizType := range []string{"notice", "avatar", "leave", "task", "health", "pickup", "logo"} {
		t.Run(bizType, func(t *testing.T) {
			authorizer := &uploadRecordingAuthorizer{decision: service.ModuleDecision{Allowed: false, Reason: "not_purchased"}}
			engine, store, repo := newUploadTestEngine(authorizer)

			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, newUploadRequest(t, "/common/upload", bizType, "photo.jpg"))

			assertUploadEnvelope(t, recorder, http.StatusOK, 0)
			assert.Equal(t, 1, store.puts)
			assert.Len(t, repo.files, 1)
			assert.Empty(t, authorizer.calls, "base 业务不得依赖 premium 授权")
		})
	}
}

func TestCommonUploadAllowsPremiumWithWriteEntitlement(t *testing.T) {
	authorizer := &uploadRecordingAuthorizer{decision: service.ModuleDecision{Allowed: true, Reason: "active"}}
	engine, store, repo := newUploadTestEngine(authorizer)

	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, newUploadRequest(t, "/common/upload", "growth", "photo.jpg"))

	assertUploadEnvelope(t, recorder, http.StatusOK, 0)
	assert.Equal(t, 1, store.puts)
	assert.Len(t, repo.files, 1)
	require.Len(t, authorizer.calls, 1)
	assert.Equal(t, "growth", authorizer.calls[0].module)
	assert.True(t, authorizer.calls[0].isWrite)
}

func TestCommonUploadAuthorizationFailureWritesNothing(t *testing.T) {
	authorizer := &uploadRecordingAuthorizer{err: errors.New("authorization unavailable")}
	engine, store, repo := newUploadTestEngine(authorizer)

	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, newUploadRequest(t, "/common/upload", "album", "photo.jpg"))

	assertUploadEnvelope(t, recorder, http.StatusInternalServerError, 50000)
	assert.Zero(t, store.puts)
	assert.Empty(t, repo.files)
}

func TestCommonUploadFaceDisabled(t *testing.T) {
	for _, path := range []string{"/common/upload", "/common/upload/batch"} {
		for _, kind := range []string{"face", " FACE "} {
			engine, store, repo := newUploadTestEngine(&uploadRecordingAuthorizer{})
			rr := httptest.NewRecorder()
			engine.ServeHTTP(rr, newUploadRequest(t, path, kind, "photo.jpg"))
			assertUploadEnvelope(t, rr, http.StatusForbidden, 40300)
			assert.Zero(t, store.puts)
			assert.Empty(t, repo.files)
		}
	}
}
