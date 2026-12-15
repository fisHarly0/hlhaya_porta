package porta

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestNativeConsent(t *testing.T) {
	for _, client := range []string{"porta-android", "porta-desktop"} {
		redirect := callback
		if client == "porta-desktop" {
			redirect = "http://127.0.0.1:32323/porta/callback"
		}
		verifier := secret()
		q := url.Values{"response_type": {"code"}, "scope": {scope}, "state": {secret()}, "client_id": {client},
			"code_challenge_method": {"S256"}, "code_challenge": {digest(verifier)}, "redirect_uri": {redirect}}
		s := NewGrants()
		for key, value := range map[string]string{"scope": "admin", "client_id": "unknown", "code_challenge_method": "plain", "redirect_uri": redirect + "/extra"} {
			old := q.Get(key)
			q.Set(key, value)
			if _, err := s.Approve("alice", q); err == nil {
				t.Fatal("unexpected grant")
			}
			q.Set(key, old)
		}
		target, err := s.Approve("alice", q)
		if err != nil {
			t.Fatal(err)
		}
		uri, err := url.Parse(target)
		if err != nil || uri.Query().Get("iss") != issuer || uri.Query().Get("state") != q.Get("state") {
			t.Fatal("callback")
		}
		form := url.Values{"code": {uri.Query().Get("code")}, "code_verifier": {secret()}, "client_id": {client},
			"grant_type": {"authorization_code"}, "redirect_uri": {redirect}}
		post := func(path string, values url.Values, want int) string {
			req := httptest.NewRequest("POST", path, strings.NewReader(values.Encode()))
			req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
			w := httptest.NewRecorder()
			s.ServeHTTP(w, req)
			if w.Code != want || w.Header().Get("Cache-Control") != "no-store" {
				t.Fatalf("%d want %d", w.Code, want)
			}
			return w.Body.String()
		}
		post("/oauth/token", form, 400)
		form.Set("code_verifier", verifier)
		var result struct {
			Token string `json:"access_token"`
		}
		if json.Unmarshal([]byte(post("/oauth/token", form, 200)), &result) != nil {
			t.Fatal("no token")
		}
		post("/oauth/token", form, 400)
		grant, err := s.Verify(context.Background(), result.Token)
		if err != nil || grant.Subject != "alice" || grant.Audience != Audience || !grant.Scopes["chat:invoke"] {
			t.Fatal("scope")
		}
		post("/oauth/revoke", url.Values{"client_id": {client}, "token": {result.Token}}, 200)
		if _, err := s.Verify(context.Background(), result.Token); err == nil {
			t.Fatal("revoked")
		}
	}
}
