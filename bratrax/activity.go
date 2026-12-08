package bratrax

import (
	"context"
	"sync"
	"time"

	"github.com/jmoiron/sqlx"
	"go.uber.org/zap"
)

// activityEvery is the most often one user's last_active_at is written. A
// dashboard load fires dozens of runtime queries; this turns them into one
// UPDATE, and still gives the superadmin Clients page minute-level freshness.
const activityEvery = 15 * time.Minute

// activityTracker stamps rill_users.last_active_at when a signed-in person uses
// the app. last_login_at alone can't show this: sessions slide (see
// refreshSession), so someone who uses Bratrax every day may never log in again.
//
// Super_admins are never stamped: when one switches into a client to look
// around, that must not read as the client using the app.
type activityTracker struct {
	write  func(ctx context.Context, userID int) error
	every  time.Duration
	now    func() time.Time
	logger *zap.Logger

	mu   sync.Mutex
	last map[int]time.Time
}

func newActivityTracker(write func(ctx context.Context, userID int) error, logger *zap.Logger) *activityTracker {
	return &activityTracker{
		write:  write,
		every:  activityEvery,
		now:    time.Now,
		logger: logger,
		last:   make(map[int]time.Time),
	}
}

// touch records that user is active. Never blocks the request: the write runs
// in the background on its own context, because the request's context is
// cancelled as soon as the response is sent. Safe on a nil tracker.
func (t *activityTracker) touch(user *User) {
	if t == nil || user == nil || user.Role == "super_admin" {
		return
	}
	now := t.now()
	t.mu.Lock()
	if prev, ok := t.last[user.ID]; ok && now.Sub(prev) < t.every {
		t.mu.Unlock()
		return
	}
	t.last[user.ID] = now
	t.mu.Unlock()

	go func(userID int) {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		if err := t.write(ctx, userID); err != nil {
			t.logger.Warn("update last active failed", zap.Int("user_id", userID), zap.Error(err))
		}
	}(user.ID)
}

// WithActivityTracking makes the mapper stamp rill_users.last_active_at as
// people use the app (see activityTracker). A setter for the same reason as
// WithSessionRefresh; a mapper built without it stamps nothing.
func (a *AuthMapper) WithActivityTracking(db *sqlx.DB) *AuthMapper {
	a.activity = newActivityTracker(func(ctx context.Context, userID int) error {
		_, err := db.ExecContext(ctx, "UPDATE rill_users SET last_active_at = NOW() WHERE id = $1", userID)
		return err
	}, a.logger)
	return a
}
