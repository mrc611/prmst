package main

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/bcrypt"
)

type application struct {
	db       *sql.DB
	insecure bool
	limits   sync.Mutex
	attempts map[string]time.Time
}

type account struct {
	ID         int64  `json:"id"`
	Email      string `json:"email"`
	Role       string `json:"role"`
	MustChange bool   `json:"mustChangePassword"`
}

func respond(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func fail(w http.ResponseWriter, status int, message string) {
	respond(w, status, map[string]string{"error": message})
}

func readJSON(w http.ResponseWriter, r *http.Request, target any) bool {
	if strings.SplitN(r.Header.Get("Content-Type"), ";", 2)[0] != "application/json" {
		fail(w, 415, "Ожидается JSON")
		return false
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil || decoder.Decode(new(any)) != io.EOF {
		fail(w, 400, "Некорректный запрос")
		return false
	}
	return true
}

func passwordHash(password string) ([]byte, error) {
	if len([]rune(password)) < 12 || len(password) > 72 {
		return nil, errors.New("пароль должен содержать минимум 12 символов и максимум 72 байта")
	}
	return bcrypt.GenerateFromPassword([]byte(password), 12)
}

func bootstrap(db *sql.DB) error {
	email := strings.ToLower(strings.TrimSpace(os.Getenv("CRM_BOOTSTRAP_EMAIL")))
	if !strings.Contains(email, "@") {
		return errors.New("укажите CRM_BOOTSTRAP_EMAIL")
	}
	hash, err := passwordHash(os.Getenv("CRM_BOOTSTRAP_PASSWORD"))
	if err != nil {
		return err
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec("LOCK TABLE crm.users IN SHARE ROW EXCLUSIVE MODE"); err != nil {
		return err
	}
	result, err := tx.Exec(`INSERT INTO crm.users (email, password_hash, role)
		SELECT $1, $2, 'superuser' WHERE NOT EXISTS (SELECT 1 FROM crm.users)`, email, string(hash))
	if err != nil {
		return err
	}
	count, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if count != 1 {
		return errors.New("первый пользователь уже создан")
	}
	return tx.Commit()
}

// provisionSuperuser is an operator-only command; HTTP account creation cannot elevate roles.
func provisionSuperuser(db *sql.DB) error {
	login := strings.ToLower(strings.TrimSpace(os.Getenv("CRM_ADMIN_LOGIN")))
	if !regexp.MustCompile(`^[a-z][a-z0-9._-]{2,63}$`).MatchString(login) {
		return errors.New("CRM_ADMIN_LOGIN: укажите логин из 3–64 латинских букв, цифр, точек, дефисов или подчёркиваний")
	}
	hash, err := passwordHash(os.Getenv("CRM_ADMIN_PASSWORD"))
	if err != nil {
		return err
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var id int64
	err = tx.QueryRow(`INSERT INTO crm.users(email,password_hash,role)
		VALUES ($1,$2,'superuser') ON CONFLICT (email) DO NOTHING RETURNING id`, login, string(hash)).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return errors.New("пользователь уже существует; пароль не изменён")
	}
	if err != nil {
		return err
	}
	if _, err = tx.Exec(`INSERT INTO crm.audit(actor_id,action) VALUES ($1,'operator_create_superuser')`, id); err != nil {
		return err
	}
	return tx.Commit()
}

func sessionHash(r *http.Request) [32]byte {
	cookie, err := r.Cookie("crm_session")
	if err != nil {
		return [32]byte{}
	}
	return sha256.Sum256([]byte(cookie.Value))
}

func (app *application) cookie(w http.ResponseWriter, value string, maxAge int) {
	http.SetCookie(w, &http.Cookie{Name: "crm_session", Value: value, Path: "/",
		MaxAge: maxAge, HttpOnly: true, Secure: !app.insecure, SameSite: http.SameSiteStrictMode})
}

func (app *application) login(w http.ResponseWriter, r *http.Request) {
	var input struct{ Email, Password string }
	if !readJSON(w, r, &input) {
		return
	}
	email := strings.ToLower(strings.TrimSpace(input.Email))
	now := time.Now()
	app.limits.Lock()
	for key, until := range app.attempts {
		if now.After(until) {
			delete(app.attempts, key)
		}
	}
	_, limited := app.attempts[email]
	if !limited && len(app.attempts) < 2048 {
		app.attempts[email] = now.Add(3 * time.Second)
	} else {
		limited = true
	}
	app.limits.Unlock()
	if limited {
		fail(w, 429, "Повторите вход через несколько секунд")
		return
	}

	var user account
	var hash string
	err := app.db.QueryRowContext(r.Context(), `SELECT id, email, role, must_change_password, password_hash
		FROM crm.users WHERE email=$1 AND active`, email).Scan(&user.ID, &user.Email, &user.Role, &user.MustChange, &hash)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		fail(w, 500, "Ошибка входа")
		return
	}
	if err != nil || bcrypt.CompareHashAndPassword([]byte(hash), []byte(input.Password)) != nil {
		fail(w, 401, "Неверные учётные данные")
		return
	}
	var random [32]byte
	if _, err := rand.Read(random[:]); err != nil {
		fail(w, 500, "Ошибка сессии")
		return
	}
	token := hex.EncodeToString(random[:])
	digest := sha256.Sum256([]byte(token))
	tx, err := app.db.BeginTx(r.Context(), nil)
	if err != nil {
		fail(w, 500, "Ошибка сессии")
		return
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(r.Context(), "INSERT INTO crm.sessions VALUES ($1,$2,now()+interval '8 hours')", digest[:], user.ID); err != nil {
		fail(w, 500, "Ошибка сессии")
		return
	}
	if _, err := tx.ExecContext(r.Context(), "INSERT INTO crm.audit(actor_id,action) VALUES ($1,'login')", user.ID); err != nil || tx.Commit() != nil {
		fail(w, 500, "Ошибка сессии")
		return
	}
	app.cookie(w, token, 8*60*60)
	respond(w, 200, user)
}

func (app *application) authenticated(allowTemporary bool, action func(http.ResponseWriter, *http.Request, account)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		digest := sessionHash(r)
		var user account
		err := app.db.QueryRowContext(r.Context(), `SELECT u.id,u.email,u.role,u.must_change_password
			FROM crm.sessions s JOIN crm.users u ON u.id=s.user_id
			WHERE s.token_hash=$1 AND s.expires_at>now() AND u.active`, digest[:]).
			Scan(&user.ID, &user.Email, &user.Role, &user.MustChange)
		if errors.Is(err, sql.ErrNoRows) {
			fail(w, 401, "Войдите в CRM")
			return
		}
		if err != nil {
			fail(w, 500, "Ошибка проверки сессии")
			return
		}
		if user.MustChange && !allowTemporary {
			fail(w, 403, "Смените временный пароль")
			return
		}
		action(w, r, user)
	}
}

func (app *application) changePassword(w http.ResponseWriter, r *http.Request, user account) {
	var input struct{ Current, Password string }
	if !readJSON(w, r, &input) {
		return
	}
	var old string
	if err := app.db.QueryRowContext(r.Context(), "SELECT password_hash FROM crm.users WHERE id=$1", user.ID).Scan(&old); err != nil {
		fail(w, 500, "Ошибка смены пароля")
		return
	}
	if bcrypt.CompareHashAndPassword([]byte(old), []byte(input.Current)) != nil || input.Current == input.Password {
		fail(w, 400, "Проверьте текущий пароль и укажите новый")
		return
	}
	hash, err := passwordHash(input.Password)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	tx, err := app.db.BeginTx(r.Context(), nil)
	if err != nil {
		fail(w, 500, "Ошибка смены пароля")
		return
	}
	defer tx.Rollback()
	result, err := tx.ExecContext(r.Context(), "UPDATE crm.users SET password_hash=$1,must_change_password=false WHERE id=$2 AND password_hash=$3", string(hash), user.ID, old)
	if err != nil {
		fail(w, 500, "Ошибка смены пароля")
		return
	}
	count, _ := result.RowsAffected()
	if count != 1 {
		fail(w, 409, "Пароль уже изменился")
		return
	}
	if _, err := tx.ExecContext(r.Context(), "DELETE FROM crm.sessions WHERE user_id=$1", user.ID); err != nil || tx.Commit() != nil {
		fail(w, 500, "Ошибка смены пароля")
		return
	}
	app.cookie(w, "", -1)
	w.WriteHeader(204)
}

func (app *application) logout(w http.ResponseWriter, r *http.Request, _ account) {
	var input struct{}
	if !readJSON(w, r, &input) {
		return
	}
	digest := sessionHash(r)
	if _, err := app.db.ExecContext(r.Context(), "DELETE FROM crm.sessions WHERE token_hash=$1", digest[:]); err != nil {
		fail(w, 500, "Ошибка завершения сессии")
		return
	}
	app.cookie(w, "", -1)
	w.WriteHeader(204)
}

func (app *application) createUser(w http.ResponseWriter, r *http.Request, actor account) {
	if actor.Role == "manager" {
		fail(w, 403, "Недостаточно прав")
		return
	}
	var input struct{ Email, Password, Role string }
	if !readJSON(w, r, &input) {
		return
	}
	email := strings.ToLower(strings.TrimSpace(input.Email))
	if !strings.Contains(email, "@") || (input.Role != "manager" && !(input.Role == "admin" && actor.Role == "superuser")) {
		fail(w, 400, "Проверьте email и роль")
		return
	}
	hash, err := passwordHash(input.Password)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	tx, err := app.db.BeginTx(r.Context(), nil)
	if err != nil {
		fail(w, 500, "Ошибка создания сотрудника")
		return
	}
	defer tx.Rollback()
	var id int64
	err = tx.QueryRowContext(r.Context(), `INSERT INTO crm.users(email,password_hash,role)
		VALUES ($1,$2,$3) ON CONFLICT (email) DO NOTHING RETURNING id`, email, string(hash), input.Role).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		fail(w, 409, "Сотрудник с таким email уже существует")
		return
	}
	if err != nil {
		fail(w, 500, "Ошибка создания сотрудника")
		return
	}
	if _, err := tx.ExecContext(r.Context(), "INSERT INTO crm.audit(actor_id,action) VALUES ($1,'create_user')", actor.ID); err != nil || tx.Commit() != nil {
		fail(w, 500, "Ошибка создания сотрудника")
		return
	}
	respond(w, 201, account{ID: id, Email: email, Role: input.Role, MustChange: true})
}
