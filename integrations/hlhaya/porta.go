// Package porta adapts the site's authenticated model plaza to native clients.
// Install on the issuer only. The desktop and Android apps never run this handler.
package porta

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	Catalog  = "/api/v1/porta/model-plaza"
	Chat     = "/api/v1/porta/chat/completions"
	Audience = "https://api.hlhaya.cn/api/v1/porta"
)

type Grant struct {
	Subject, Client, Audience, Session string
	Expires                            time.Time
	Scopes                             map[string]bool
}
type Model struct {
	Name string   `json:"name"`
	Rate *float64 `json:"rate_multiplier,omitempty"`
}
type Group struct {
	ID       int64    `json:"id"`
	Name     string   `json:"name"`
	Rate     float64  `json:"rate_multiplier"`
	UserRate *float64 `json:"user_rate_multiplier,omitempty"`
	Models   []Model  `json:"models"`
}
type Message struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}
type Turn struct {
	Group    int64     `json:"group_id"`
	Model    string    `json:"model"`
	Messages []Message `json:"messages"`
	Stream   bool      `json:"stream"`
}

// Verify authenticates the access token against the current session and revocation
// state. Visible returns the intersection of current plaza visibility and callable
// text models. Invoke must check live entitlements, quota, price and accounting
// atomically before dispatch. Never map to a default group or create a user key.
type Site interface {
	Verify(context.Context, string) (Grant, error)
	Visible(context.Context, Grant) ([]Group, error)
	Invoke(http.ResponseWriter, context.Context, Grant, Turn)
}

// Optional account report. Unknown amounts stay nil. The site aggregates at
// the account level before projection, never by inventing an API key.
type Metric struct {
	Date     string   `json:"date,omitempty"`
	Model    string   `json:"model,omitempty"`
	Requests int64    `json:"requests"`
	Tokens   *int64   `json:"total_tokens,omitempty"`
	Cost     *float64 `json:"actual_cost,omitempty"`
}
type Wallet struct {
	Balance   *float64 `json:"balance,omitempty"`
	Remaining *float64 `json:"remaining,omitempty"`
	Daily     []Metric `json:"daily_usage,omitempty"`
	Models    []Metric `json:"model_stats,omitempty"`
}
type Reporter interface {
	CNYReport(context.Context, Grant) (Wallet, error)
}

type Handler struct{ Site Site }

func (h Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	chat := r.URL.Path == Chat && r.Method == "POST"
	if !chat && !(r.URL.Path == Catalog && r.Method == "GET") {
		w.WriteHeader(404)
		return
	}
	if h.Site == nil || r.URL.RawQuery != "" || len(r.Header.Values("Authorization")) != 1 {
		w.WriteHeader(401)
		return
	}
	key, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok || len(key) < 32 || len(key) > 1024 || strings.ContainsAny(key, " \r\n\t") {
		w.WriteHeader(401)
		return
	}
	ctx := r.Context()
	auth, err := h.Site.Verify(ctx, key)
	if err != nil || auth.Subject == "" || auth.Session == "" || auth.Audience != Audience ||
		(auth.Client != "porta-android" && auth.Client != "porta-desktop") || !time.Now().Before(auth.Expires) {
		w.WriteHeader(401)
		return
	}
	if !auth.Scopes["models:read"] || !auth.Scopes["profile:read"] || chat && !auth.Scopes["chat:invoke"] {
		w.WriteHeader(403)
		return
	}
	groups, err := h.Site.Visible(ctx, auth)
	if err != nil || len(groups) > 256 {
		w.WriteHeader(503)
		return
	}
	allowed := make(map[int64]map[string]bool)
	for _, g := range groups {
		if g.ID <= 0 || g.ID > 9007199254740991 || allowed[g.ID] != nil || g.Name == "" || len(g.Models) < 1 || len(g.Models) > 1000 {
			w.WriteHeader(503)
			return
		}
		allowed[g.ID] = map[string]bool{}
		for _, m := range g.Models {
			if m.Name == "" || allowed[g.ID][m.Name] {
				w.WriteHeader(503)
				return
			}
			allowed[g.ID][m.Name] = true
		}
	}
	if !chat {
		if groups == nil {
			groups = []Group{}
		}
		result := map[string]any{"sub": auth.Subject, "groups": groups}
		if source, ok := h.Site.(Reporter); ok && auth.Scopes["balance:read"] {
			if report, err := source.CNYReport(ctx, auth); err == nil && len(report.Daily) <= 90 {
				result["report"] = struct {
					Wallet
					Mode string `json:"mode"`
					Unit string `json:"unit"`
				}{report, "unrestricted", "CNY"}
			}
		}
		data, err := json.Marshal(result)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(data)
		return
	}
	turn, err := parse(http.MaxBytesReader(w, r.Body, 2<<20))
	if err != nil {
		w.WriteHeader(400)
		return
	}
	if !allowed[turn.Group][turn.Model] || !time.Now().Before(auth.Expires) {
		w.WriteHeader(403)
		return
	}
	h.Site.Invoke(w, ctx, auth, turn)
}

func parse(body io.Reader) (Turn, error) {
	var turn Turn
	bad := errors.New("invalid Porta turn")
	raw, err := io.ReadAll(body)
	if err != nil || !utf8.Valid(raw) {
		return turn, bad
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if d.Decode(&turn) != nil || d.Decode(new(any)) != io.EOF || len(turn.Messages) == 0 ||
		len(turn.Messages) > 130 || turn.Messages[len(turn.Messages)-1].Role != "user" {
		return turn, bad
	}
	// Forward reconstructed typed fields only. No renderer headers, paths, keys,
	// arbitrary provider options or billing overrides cross this boundary.
	for i, m := range turn.Messages {
		if strings.TrimSpace(m.Content) == "" || (m.Role != "assistant" && m.Role != "user" && !(m.Role == "system" && i == 0)) {
			return turn, bad
		}
	}
	return turn, nil
}
