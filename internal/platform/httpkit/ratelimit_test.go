package httpkit

import (
	"testing"
	"time"
)

func TestAnAddressPastTheLimitWaitsForTheNextWindow(t *testing.T) {
	now := time.Date(2026, 12, 18, 10, 0, 0, 0, time.UTC)
	l := NewAddressLimiter(2, time.Minute, func() time.Time { return now })
	for range 2 {
		if !l.Allow("a") {
			t.Fatal("the first two requests are within the limit")
		}
	}
	if l.Allow("a") {
		t.Fatal("the third request in the window is over the limit")
	}
	if !l.Allow("b") {
		t.Fatal("another address has its own window")
	}
	now = now.Add(time.Minute)
	if !l.Allow("a") {
		t.Fatal("the next window starts again")
	}
	if len(l.counts) != 1 {
		t.Fatalf("windows kept = %d, want only the live one", len(l.counts))
	}
}

func TestTooManyAddressesAreRefusedInsteadOfGrowingTheMemory(t *testing.T) {
	now := time.Date(2026, 12, 18, 10, 0, 0, 0, time.UTC)
	l := NewAddressLimiter(5, time.Minute, func() time.Time { return now })
	l.maxCount = 2
	if !l.Allow("a") || !l.Allow("b") {
		t.Fatal("two addresses fit")
	}
	if l.Allow("c") {
		t.Fatal("a third address does not fit until the window ends")
	}
	if !l.Allow("a") {
		t.Fatal("a known address keeps its window")
	}
}

func TestAZeroLimitIsOff(t *testing.T) {
	l := NewAddressLimiter(0, time.Minute, time.Now)
	for range 10 {
		if !l.Allow("a") {
			t.Fatal("a zero limit lets everything through")
		}
	}
}
