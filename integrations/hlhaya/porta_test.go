package porta

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

type fixture struct {
	grant  Grant
	groups []Group
	sent   []Turn
}

func (f *fixture) Verify(_ context.Context, key string) (Grant, error) {
	if key != strings.Repeat("x", 40) {
		return Grant{}, nil
	}
	return f.grant, nil
}
func (f *fixture) Visible(_ context.Context, g Grant) ([]Group, error) { return f.groups, nil }
func (f *fixture) Invoke(w http.ResponseWriter, _ context.Context, g Grant, turn Turn) {
	if g.Subject != "alice" {
		panic("subject")
	}
	f.sent = append(f.sent, turn)
	w.WriteHeader(200)
}
func (f *fixture) CNYReport(context.Context, Grant) (Wallet, error) {
	value := 0.0
	return Wallet{Balance: &value}, nil
}
func TestPlaza(t *testing.T) {
	f := &fixture{grant: Grant{"alice", "porta-android", Audience, "session", time.Now().Add(time.Minute),
		map[string]bool{"profile:read": true, "models:read": true, "chat:invoke": true}},
		groups: []Group{{11, "one", 2, nil, []Model{{"a", nil}}}, {22, "two", 1, nil, []Model{{"b", nil}}}}}
	request := func(body string, code int) string {
		method, path := "POST", Chat
		if body == "" {
			method, path = "GET", Catalog
		}
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Authorization", "Bearer "+strings.Repeat("x", 40))
		w := httptest.NewRecorder()
		Handler{f}.ServeHTTP(w, r)
		if w.Code != code || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%d want %d", w.Code, code)
		}
		return w.Body.String()
	}
	out := request("", 200)
	if strings.Contains(out, "balance") {
		t.Fatal("ungranted report")
	}
	f.grant.Scopes["balance:read"] = true
	wallet := request("", 200)
	if !strings.Contains(wallet, `"unit":"CNY"`) || !strings.Contains(wallet, `"balance":0`) {
		t.Fatal("missing zero")
	}
	if !strings.Contains(out, `"sub":"alice"`) || strings.Contains(out, "session") {
		t.Fatal(out)
	}
	body := `{"group_id":11,"model":"a","stream":true,"messages":[{"role":"user","content":"hi"}]}`
	request(body, 200)
	request(strings.Replace(body, "11", "22", 1), 403)
	request(strings.Replace(body, "11", "0", 1), 403)
	request(strings.Replace(body, "11", "11.1", 1), 400)
	request(strings.Replace(body, "11", `11,"user_id":1`, 1), 400)
	request(body+"{}", 400)
	request(strings.Replace(body, "user", "tool", 1), 400)
	f.groups = f.groups[1:]
	request(body, 403)
	f.grant.Scopes["chat:invoke"] = false
	request(strings.ReplaceAll(strings.Replace(body, "11", "22", 1), `"a"`, `"b"`), 403)
	f.grant.Audience = "wrong"
	request("", 401)
	f.grant.Audience = Audience
	f.grant.Expires = time.Now().Add(-time.Minute)
	request("", 401)
	if len(f.sent) != 1 || f.sent[0].Group != 11 || !f.sent[0].Stream {
		t.Fatal("extra or misrouted charged request")
	}
}
