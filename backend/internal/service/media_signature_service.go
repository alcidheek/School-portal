package service

import (
	"bytes"
	"context"
	"fmt"
	"image"
	"io"
	"path"
	"strings"

	"github.com/google/uuid"
)

type SignatureRepository interface {
	GetSignatureObjectKey(context.Context, uuid.UUID) (*string, error)
	ReplaceSignatureObjectKey(
		context.Context, uuid.UUID, *string, *string,
	) error
}

func (s *MediaService) signature(id uuid.UUID) (mediaReference, error) {
	if id == uuid.Nil {
		return mediaReference{}, ErrInvalidInput
	}
	users, ok := s.users.(SignatureRepository)
	if !ok {
		return mediaReference{}, ErrMediaStorage
	}
	return mediaReference{
		get: func(ctx context.Context) (*string, error) {
			return users.GetSignatureObjectKey(ctx, id)
		},
		cas: func(ctx context.Context, old, next *string) error {
			return users.ReplaceSignatureObjectKey(ctx, id, old, next)
		},
		prefix: "profile-signatures/" + id.String() + "/",
	}, nil
}

// UploadSignature replaces only the current profile signature.
// The caller must derive id from the authenticated user.
func (s *MediaService) UploadSignature(
	ctx context.Context,
	id uuid.UUID,
	filename string,
	input io.Reader,
) error {
	ref, err := s.signature(id)
	if err != nil {
		return err
	}
	if input == nil || strings.ToLower(path.Ext(filename)) != ".png" {
		return fmt.Errorf("%w: a PNG signature is required", ErrInvalidInput)
	}
	data, err := io.ReadAll(io.LimitReader(
		mediaContextReader{ctx, input}, MaxMediaBytes+1,
	))
	if err != nil {
		return mediaError(ctx, err)
	}
	if len(data) == 0 || len(data) > MaxMediaBytes {
		return fmt.Errorf("%w: signature must contain 1 to %d bytes",
			ErrInvalidInput, MaxMediaBytes)
	}
	_, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || format != "png" {
		return fmt.Errorf("%w: signature content must be PNG", ErrInvalidInput)
	}
	// Existing validation fully decodes, bounds pixels and normalizes PNG,
	// preserving transparency while stripping metadata and trailing content.
	return s.replace(ctx, ref, bytes.NewReader(data))
}

func (s *MediaService) DownloadSignature(
	ctx context.Context,
	id uuid.UUID,
) (io.ReadCloser, error) {
	ref, err := s.signature(id)
	if err != nil {
		return nil, err
	}
	return s.download(ctx, ref)
}

func (s *MediaService) DeleteSignature(
	ctx context.Context,
	id uuid.UUID,
) error {
	ref, err := s.signature(id)
	if err != nil {
		return err
	}
	return s.remove(ctx, ref)
}
