package bratrax

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"go.uber.org/zap"
)

// recordingWriter collects the user ids activityTracker writes, so tests can
// wait for the background goroutine.
type recordingWriter struct {
	mu  sync.Mutex
	ids []int
}

func (w *recordingWriter) write(_ context.Context, userID int) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.ids = append(w.ids, userID)
	return nil
}

func (w *recordingWriter) written() []int {
	w.mu.Lock()
	defer w.mu.Unlock()
	return append([]int(nil), w.ids...)
}

func TestActivityTracker_ThrottlesPerUser(t *testing.T) {
	w := &recordingWriter{}
	tr := newActivityTracker(w.write, zap.NewNop())
	now := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
	tr.now = func() time.Time { return now }

	alice := &User{ID: 1, Role: "admin"}
	bob := &User{ID: 2, Role: "viewer"}

	tr.touch(alice)
	tr.touch(alice) // same instant: throttled
	tr.touch(bob)
	require.Eventually(t, func() bool { return len(w.written()) == 2 }, time.Second, 5*time.Millisecond)

	now = now.Add(activityEvery - time.Second)
	tr.touch(alice) // still inside the window
	now = now.Add(2 * time.Second)
	tr.touch(alice) // window passed
	require.Eventually(t, func() bool { return len(w.written()) == 3 }, time.Second, 5*time.Millisecond)
	require.ElementsMatch(t, []int{1, 2, 1}, w.written())
}

func TestActivityTracker_SkipsSuperAdmin(t *testing.T) {
	w := &recordingWriter{}
	tr := newActivityTracker(w.write, zap.NewNop())

	tr.touch(&User{ID: 7, Role: "super_admin"})
	tr.touch(nil)
	tr.touch(&User{ID: 8, Role: "admin"})
	require.Eventually(t, func() bool { return len(w.written()) == 1 }, time.Second, 5*time.Millisecond)
	require.Equal(t, []int{8}, w.written())
}

func TestActivityTracker_NilIsNoop(t *testing.T) {
	var tr *activityTracker
	require.NotPanics(t, func() { tr.touch(&User{ID: 1, Role: "admin"}) })
}
