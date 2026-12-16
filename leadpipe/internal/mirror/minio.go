package mirror

import (
	"bytes"
	"context"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"

	"leadpipe/internal/config"
)

// MinIOSnapshotter сохраняет HTML в MinIO.
type MinIOSnapshotter struct {
	client *minio.Client
	bucket string
}

// NewMinIOSnapshotter создаёт клиент MinIO из конфига. При пустых ключах возвращает nil.
func NewMinIOSnapshotter(cfg config.Config) (*MinIOSnapshotter, error) {
	if cfg.MINIO_ENDPOINT == "" || cfg.MINIO_ACCESS_KEY == "" || cfg.MINIO_SECRET_KEY == "" {
		return nil, nil
	}
	cl, err := minio.New(cfg.MINIO_ENDPOINT, &minio.Options{
		Creds:  credentials.NewStaticV4(cfg.MINIO_ACCESS_KEY, cfg.MINIO_SECRET_KEY, ""),
		Secure: cfg.MINIO_USE_SSL,
	})
	if err != nil {
		return nil, err
	}
	return &MinIOSnapshotter{client: cl, bucket: cfg.MINIO_BUCKET}, nil
}

// Save загружает снапшот в бакет.
func (s *MinIOSnapshotter) Save(ctx context.Context, _ string, key string, data []byte) error {
	_, err := s.client.PutObject(ctx, s.bucket, key, bytes.NewReader(data), int64(len(data)), minio.PutObjectOptions{
		ContentType: "text/html; charset=utf-8",
	})
	if err != nil {
		// Пробуем создать бакет один раз.
		if mkErr := s.client.MakeBucket(ctx, s.bucket, minio.MakeBucketOptions{}); mkErr == nil {
			_, err = s.client.PutObject(ctx, s.bucket, key, bytes.NewReader(data), int64(len(data)), minio.PutObjectOptions{
				ContentType: "text/html; charset=utf-8",
			})
		}
	}
	return err
}
