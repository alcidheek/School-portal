package service

import (
	"context"
	"io"
	"strings"

	"github.com/alcidheek/school-portal/internal/model"
	"github.com/google/uuid"
)

// Staff access uses the existing version-specific review authorization.
func (s *ResultService) DownloadClassResultSignature(
	ctx context.Context,
	actor uuid.UUID,
	versionID uuid.UUID,
	signerRole model.Role,
) (io.ReadCloser, error) {
	if signerRole != model.RoleTeacher && signerRole != model.RoleAdmin {
		return nil, ErrInvalidInput
	}
	review, err := s.ReviewClassResult(ctx, actor, versionID)
	if err != nil {
		return nil, err
	}
	return s.downloadVersionSignature(ctx, review.Version, signerRole)
}

// Student access is restricted to the student's own published report card.
func (s *ResultService) DownloadPublishedResultSignature(
	ctx context.Context,
	studentID uuid.UUID,
	sessionID uuid.UUID,
	termID uuid.UUID,
	signerRole model.Role,
	classIDs ...uuid.UUID,
) (io.ReadCloser, error) {
	if signerRole != model.RoleTeacher && signerRole != model.RoleAdmin {
		return nil, ErrInvalidInput
	}
	card, err := s.GetPublishedClassReportCard(
		ctx, studentID, sessionID, termID, classIDs...,
	)
	if err != nil {
		return nil, err
	}
	return s.downloadVersionSignature(ctx, card.Version, signerRole)
}

func (s *ResultService) downloadVersionSignature(
	ctx context.Context,
	version model.ClassResultVersion,
	signerRole model.Role,
) (io.ReadCloser, error) {
	var key *string
	switch signerRole {
	case model.RoleTeacher:
		if version.ClassTeacherSignedBy == nil ||
			version.ClassTeacherSignedAt == nil {
			return nil, ErrNotFound
		}
		key = version.ClassTeacherSignatureObjectKey
	case model.RoleAdmin:
		if version.AdminApprovedBy == nil || version.AdminApprovedAt == nil {
			return nil, ErrNotFound
		}
		key = version.AdministratorSignatureObjectKey
	default:
		return nil, ErrInvalidInput
	}
	if key == nil {
		return nil, ErrNotFound
	}

	prefix := "result-signatures/" + version.ID.String() + "/" +
		strings.ToLower(string(signerRole)) + "/"
	if !strings.HasPrefix(*key, prefix) {
		return nil, ErrMediaStorage
	}
	if s.signatureService == nil || s.signatureService.storage == nil {
		return nil, ErrMediaStorage
	}
	reader, err := s.signatureService.storage.Download(ctx, *key)
	if err != nil {
		return nil, mediaError(ctx, err)
	}
	return reader, nil
}
