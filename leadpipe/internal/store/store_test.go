package store

import (
	"context"
	"errors"
	"testing"

	"leadpipe/internal/errs"
)

func TestOrgUpsertAndSignals(t *testing.T) {
	ctx := context.Background()
	s := NewMemory()
	id, err := s.UpsertOrg(ctx, Org{Name: "ООО Ромашка", Domain: "romashka.ru", Phone: "+79990001122"})
	if err != nil || id == 0 {
		t.Fatalf("org: %v %d", err, id)
	}
	id2, err := s.UpsertOrg(ctx, Org{Name: "Ромашка 2", Domain: "romashka.ru"})
	if err != nil || id2 != id {
		t.Fatalf("org upsert: %v %d", err, id2)
	}
	sigID, err := s.UpsertSignal(ctx, Signal{OrgID: id, Kind: "tender", Hash: "h1", URL: "https://x/1", Payload: map[string]any{"sum": 10}})
	if err != nil || sigID == 0 {
		t.Fatalf("signal: %v %d", err, sigID)
	}
	sigID2, err := s.UpsertSignal(ctx, Signal{OrgID: id, Kind: "tender", Hash: "h1", URL: "https://x/1b"})
	if err != nil || sigID2 != sigID {
		t.Fatalf("signal upsert: %v %d", err, sigID2)
	}
	sigs, err := s.SignalsByOrg(ctx, id)
	if err != nil || len(sigs) != 1 || sigs[0].URL != "https://x/1b" {
		t.Fatalf("signals: %v %+v", err, sigs)
	}
}

func TestContactAndHash(t *testing.T) {
	ctx := context.Background()
	s := NewMemory()
	cid, err := s.UpsertContact(ctx, Contact{DedupKey: "k1", Email: "A@B.ru", Domain: "b.ru", Source: "tender"})
	if err != nil || cid == 0 {
		t.Fatalf("contact: %v", err)
	}
	cid2, err := s.UpsertContact(ctx, Contact{DedupKey: "k1", Phone: "+79990001122"})
	if err != nil || cid2 != cid {
		t.Fatalf("contact upsert: %v", err)
	}
	if _, err := s.LastHash(ctx, "https://x/a"); !errors.Is(err, errs.ErrNotFound) {
		t.Fatalf("want ErrNotFound, got %v", err)
	}
	if err := s.SaveHash(ctx, "https://x/a", "abc"); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveHash(ctx, "https://x/a", "def"); err != nil {
		t.Fatal(err)
	}
	h, err := s.LastHash(ctx, "https://x/a")
	if err != nil || h != "def" {
		t.Fatalf("hash: %v %q", err, h)
	}
}
