package httpkit

import (
	"sync"
	"time"
)

// AddressLimiter counts requests per address in fixed windows, in the memory of one replica. It only keeps bursts of
// one browser from reaching Kagi; Kagi is the one that limits and locks the sign-in (ADR 30, point 4).
type AddressLimiter struct {
	limit  int
	window time.Duration
	now    func() time.Time

	mu       sync.Mutex
	counts   map[string]*addressWindow
	sweptAt  time.Time
	maxCount int
}

type addressWindow struct {
	start time.Time
	count int
}

const maxTrackedAddresses = 100_000

func NewAddressLimiter(limit int, window time.Duration, now func() time.Time) *AddressLimiter {
	return &AddressLimiter{limit: limit, window: window, now: now, counts: map[string]*addressWindow{}, maxCount: maxTrackedAddresses}
}

// Allow counts one request of the address and says whether it is within the limit of its window.
func (l *AddressLimiter) Allow(address string) bool {
	if l == nil || l.limit <= 0 {
		return true
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	l.sweep(now)
	w, ok := l.counts[address]
	if !ok || now.Sub(w.start) >= l.window {
		if !ok && len(l.counts) >= l.maxCount {
			return false
		}
		l.counts[address] = &addressWindow{start: now, count: 1}
		return true
	}
	w.count++
	return w.count <= l.limit
}

// sweep drops the windows already over, once per window, so the map holds only the addresses seen lately.
func (l *AddressLimiter) sweep(now time.Time) {
	if now.Sub(l.sweptAt) < l.window {
		return
	}
	for address, w := range l.counts {
		if now.Sub(w.start) >= l.window {
			delete(l.counts, address)
		}
	}
	l.sweptAt = now
}
