package service

import (
	"bytes"
	"context"
	"database/sql"
	"fmt"
	"strings"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

type ResultSignatureSnapshot struct {
	ObjectKey  *string
	SignerName string
}

type ResultSignatureService struct {
	storage MediaStorage
}

func NewResultSignatureService(storage MediaStorage) *ResultSignatureService {
	return &ResultSignatureService{storage: storage}
}

// Capture must be called after actor/version authorization, while the caller
// holds the result workflow transaction lock. Profile signature replacement
// uses the same lock, preventing deletion during this copy.
func (s *ResultSignatureService) Capture(
	ctx context.Context,
	tx *sql.Tx,
	actor uuid.UUID,
	versionID uuid.UUID,
	role model.Role,
) (*ResultSignatureSnapshot, error) {
	if tx == nil || actor == uuid.Nil || versionID == uuid.Nil {
		return nil, ErrInvalidInput
	}
	if role != model.RoleTeacher && role != model.RoleAdmin {
		return nil, ErrResourceForbidden
	}

	var currentKey sql.NullString
	snapshot := &ResultSignatureSnapshot{}
	err := tx.QueryRowContext(ctx, `
		SELECT full_name, signature_object_key
		FROM users
		WHERE id=$1 AND is_active AND role=$2
		FOR SHARE
	`, actor, role).Scan(&snapshot.SignerName, &currentKey)
	if err != nil {
		return nil, mediaError(ctx, err)
	}
	if strings.TrimSpace(snapshot.SignerName) == "" {
		return nil, fmt.Errorf("%w: signer name is required", ErrInvalidInput)
	}

	// A name snapshot is required even without a handwritten signature.
	if !currentKey.Valid {
		return snapshot, nil
	}
	if s.storage == nil {
		return nil, ErrMediaStorage
	}

	reader, err := s.storage.Download(ctx, currentKey.String)
	if err != nil {
		return nil, mediaError(ctx, err)
	}
	data, mime, validationErr := validateMedia(ctx, reader)
	closeErr := reader.Close()
	if validationErr != nil {
		return nil, validationErr
	}
	if closeErr != nil {
		return nil, mediaError(ctx, closeErr)
	}

	id, err := uuid.NewRandom()
	if err != nil {
		return nil, ErrMediaStorage
	}
	key := "result-signatures/" + versionID.String() + "/" +
		strings.ToLower(string(role)) + "/" + id.String()
	if err := s.storage.Upload(
		ctx, key, bytes.NewReader(data), int64(len(data)), mime,
	); err != nil {
		return nil, mediaError(ctx, err)
	}
	snapshot.ObjectKey = &key
	return snapshot, nil
}
