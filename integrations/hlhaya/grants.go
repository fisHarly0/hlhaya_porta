package porta

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"sync"
	"time"
)

const (
	issuer   = "https://api.hlhaya.cn"
	scope    = "profile:read models:read balance:read chat:invoke"
	callback = issuer + "/porta/android/callback"
)

var (
	opaque   = regexp.MustCompile(`^[a-zA-Z0-9._~-]{1,128}$`)
	nonce    = regexp.MustCompile(`^[a-zA-Z0-9_-]{43}$`)
	loopback = regexp.MustCompile(`^http://127\.0\.0\.1:([1-9][0-9]{0,4})/porta/callback$`)
	invalid  = errors.New("invalid authorization")
)

func secret() string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return base64.RawURLEncoding.EncodeToString(b)
}
func digest(s string) string {
	b := sha256.Sum256([]byte(s))
	return base64.RawURLEncoding.EncodeToString(b[:])
}
func one(q url.Values, key string) string {
	if len(q[key]) != 1 {
		return ""
	}
	return q.Get(key)
}

type pending struct {
	subject, client, redirect, challenge string
	expires                              time.Time
}
type lease struct {
	subject, client, session string
	expires                  time.Time
}

// Grants is a single-instance adapter for integration testing. No persistence:
// all sessions expire on restart. Multi-instance deployments require a shared
// transactional store with single-use authorization codes and revocation.
type Grants struct {
	mu     sync.Mutex
	codes  map[string]pending
	tokens map[string]lease
}

func NewGrants() *Grants {
	return &Grants{codes: make(map[string]pending), tokens: make(map[string]lease)}
}
func (s *Grants) prune(now time.Time) {
	for k, c := range s.codes {
		if !now.Before(c.expires) {
			delete(s.codes, k)
		}
	}
	for k, g := range s.tokens {
		if !now.Before(g.expires) {
			delete(s.tokens, k)
		}
	}
}

// Validate before rendering consent. An application may only request the
// documented read and invoke permissions at its own registered callback.
func Validate(q url.Values) error {
	if len(q) != 7 || one(q, "response_type") != "code" || one(q, "scope") != scope ||
		one(q, "code_challenge_method") != "S256" || !nonce.MatchString(one(q, "code_challenge")) ||
		!nonce.MatchString(one(q, "state")) {
		return invalid
	}
	redirect := one(q, "redirect_uri")
	switch one(q, "client_id") {
	case "porta-android":
		if redirect != callback {
			return invalid
		}
	case "porta-desktop":
		parts := loopback.FindStringSubmatch(redirect)
		if len(parts) != 2 {
			return invalid
		}
		port, err := strconv.Atoi(parts[1])
		if err != nil || port < 1024 || port > 65535 {
			return invalid
		}
	default:
		return invalid
	}
	return nil
}

// Approve is called by the site only after its own login, CSRF and consent
// checks. The subject and original parameters must come from the server session.
func (s *Grants) Approve(subject string, q url.Values) (string, error) {
	if !opaque.MatchString(subject) || Validate(q) != nil {
		return "", invalid
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	s.prune(now)
	if len(s.codes) >= 4096 || len(s.tokens) >= 4096 {
		return "", invalid
	}
	code := secret()
	target := one(q, "redirect_uri")
	s.codes[digest(code)] = pending{subject, one(q, "client_id"), target, one(q, "code_challenge"), now.Add(90 * time.Second)}
	query := url.Values{"code": {code}, "state": {one(q, "state")}, "iss": {issuer}}
	return target + "?" + query.Encode(), nil
}
func (s *Grants) Verify(ctx context.Context, token string) (Grant, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	lease, ok := s.tokens[digest(token)]
	if !ok || ctx.Err() != nil || !time.Now().Before(lease.expires) {
		return Grant{}, invalid
	}
	return Grant{Subject: lease.subject, Client: lease.client, Session: lease.session, Audience: Audience,
		Expires: lease.expires, Scopes: map[string]bool{"profile:read": true, "models:read": true, "balance:read": true, "chat:invoke": true}}, nil
}
func (s *Grants) RevokeSubject(subject string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for key, value := range s.codes {
		if value.subject == subject {
			delete(s.codes, key)
		}
	}
	for key, value := range s.tokens {
		if value.subject == subject {
			delete(s.tokens, key)
		}
	}
}

func (s *Grants) exchange(form url.Values) (string, lease, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	s.prune(now)
	key := digest(one(form, "code"))
	c, ok := s.codes[key]
	verifier := one(form, "code_verifier")
	if !ok || len(form) != 5 || one(form, "grant_type") != "authorization_code" ||
		!nonce.MatchString(verifier) || c.client != one(form, "client_id") || c.redirect != one(form, "redirect_uri") ||
		c.challenge != digest(verifier) || len(s.tokens) >= 4096 {
		return "", lease{}, invalid
	}
	delete(s.codes, key)
	token := secret()
	g := lease{c.subject, c.client, secret(), now.Add(15 * time.Minute)}
	s.tokens[digest(token)] = g
	return token, g, nil
}

// ServeHTTP deliberately does not implement an unauthenticated approval route.
func (s *Grants) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Pragma", "no-cache")
	if r.Method != "POST" || r.URL.RawQuery != "" {
		w.WriteHeader(400)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 8192)
	if r.ParseForm() != nil {
		w.WriteHeader(400)
		return
	}
	switch r.URL.Path {
	case "/oauth/token":
		token, lease, err := s.exchange(r.PostForm)
		if err != nil {
			w.WriteHeader(400)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"access_token": token, "token_type": "Bearer", "scope": scope,
			"sub": lease.subject, "expires_in": 900})
	case "/oauth/revoke":
		key := digest(one(r.PostForm, "token"))
		s.mu.Lock()
		if g, ok := s.tokens[key]; ok && g.client == one(r.PostForm, "client_id") {
			delete(s.tokens, key)
		}
		s.mu.Unlock()
		w.WriteHeader(200)
	default:
		w.WriteHeader(404)
	}
}
