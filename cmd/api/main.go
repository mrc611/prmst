package main

import (
	"context"
	"database/sql"
	"embed"
	"errors"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	_ "github.com/jackc/pgx/v5/stdlib"
)

//go:embed web
var web embed.FS

func (app *application) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /store/catalog.json", app.publicStore)
	mux.HandleFunc("GET /store/content.json", app.publicStore)
	mux.HandleFunc("GET /api/workspace/{key}", app.authenticated(false, app.workspaceSettings))
	mux.HandleFunc("POST /api/workspace/{key}", app.authenticated(false, app.workspaceSettings))
	store, err := fs.Sub(web, "web/store")
	if err != nil {
		panic(err)
	}
	mux.Handle("GET /store", http.RedirectHandler("/store/", http.StatusTemporaryRedirect))
	mux.Handle("GET /store/", http.StripPrefix("/store/", http.FileServer(http.FS(store))))
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write([]byte("{\"status\":\"ok\"}\n"))
	})
	mux.HandleFunc("POST /api/login", app.login)
	mux.HandleFunc("GET /api/me", app.authenticated(true, func(w http.ResponseWriter, _ *http.Request, user account) {
		respond(w, 200, user)
	}))
	mux.HandleFunc("POST /api/password", app.authenticated(true, app.changePassword))
	mux.HandleFunc("POST /api/logout", app.authenticated(true, app.logout))
	mux.HandleFunc("POST /api/users", app.authenticated(false, app.createUser))
	mux.HandleFunc("GET /api/assignees", app.authenticated(false, app.assignees))
	mux.HandleFunc("POST /api/assign/{kind}/{id}", app.authenticated(false, app.assign))
	mux.HandleFunc("POST /api/companies", app.authenticated(false, app.saveCompany))
	mux.HandleFunc("POST /api/companies/{company}", app.authenticated(false, app.saveCompany))
	mux.HandleFunc("POST /api/companies/{company}/requisites", app.authenticated(false, app.companyRequisites))
	mux.HandleFunc("POST /api/party", app.authenticated(false, app.lookupParty))
	mux.HandleFunc("POST /api/forager/company", app.authenticated(false, app.lookupForagerCompany))
	mux.HandleFunc("GET /api/directory", app.authenticated(false, app.directory))
	mux.HandleFunc("GET /api/contacts", app.authenticated(false, app.contacts))
	mux.HandleFunc("POST /api/contacts", app.authenticated(false, app.saveContact))
	mux.HandleFunc("POST /api/contacts/{contact}", app.authenticated(false, app.saveContact))
	mux.HandleFunc("POST /api/deals/{deal}", app.authenticated(false, app.updateDeal))
	mux.HandleFunc("POST /api/contacts/extract", app.authenticated(false, app.extractContacts))
	mux.HandleFunc("POST /api/contacts/import", app.authenticated(false, app.importContacts))
	mux.HandleFunc("GET /api/deals", app.authenticated(false, app.deals))
	mux.HandleFunc("POST /api/deals", app.authenticated(false, app.createDeal))
	mux.HandleFunc("POST /api/deals/{deal}/stage", app.authenticated(false, app.changeStage))
	mux.HandleFunc("GET /api/deals/{deal}/stages", app.authenticated(false, app.stageHistory))
	mux.HandleFunc("GET /api/callbacks", app.authenticated(false, app.callbacks))
	mux.HandleFunc("POST /api/callbacks/{callback}/status", app.authenticated(false, app.finishCallback))
	mux.HandleFunc("POST /api/calls", app.authenticated(false, app.saveCall))
	mux.HandleFunc("GET /api/contacts/{contact}/calls", app.authenticated(false, app.history))
	mux.HandleFunc("/api/", http.NotFound)
	ui, err := fs.Sub(web, "web")
	if err != nil {
		panic(err)
	}
	crmFiles := http.FileServer(http.FS(ui))
	mux.Handle("/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Keep the CRM shell and its modules on the same release after local deploys.
		w.Header().Set("Cache-Control", "no-cache")
		crmFiles.ServeHTTP(w, r)
	}))
	return mux
}

func run() error {
	dsn := os.Getenv("CRM_DATABASE_URL")
	if dsn == "" {
		return errors.New("укажите CRM_DATABASE_URL")
	}
	db, err := sql.Open("pgx", dsn)
	if err != nil {
		return err
	}
	defer db.Close()
	ctxDB, cancelDB := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancelDB()
	if err := db.PingContext(ctxDB); err != nil {
		return err
	}
	if len(os.Args) > 1 {
		if len(os.Args) == 2 && os.Args[1] == "create-superuser" {
			return provisionSuperuser(db)
		}
		if len(os.Args) == 2 && os.Args[1] == "bootstrap" {
			return bootstrap(db)
		}
		return errors.New("неизвестная команда")
	}
	insecure := os.Getenv("CRM_LOCAL_HTTP") == "1"
	app := &application{db: db, insecure: insecure, attempts: make(map[string]time.Time)}
	address := os.Getenv("CRM_HTTP_ADDR")
	if address == "" {
		address = "127.0.0.1:8081"
	}
	if insecure {
		host, _, err := net.SplitHostPort(address)
		if err != nil || !net.ParseIP(host).IsLoopback() {
			return errors.New("CRM_LOCAL_HTTP разрешён только на loopback-адресе")
		}
	}
	server := &http.Server{
		Addr:              address,
		Handler:           app.routes(),
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	result := make(chan error, 1)
	go func() {
		result <- server.ListenAndServe()
	}()

	select {
	case err := <-result:
		return err
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := server.Shutdown(shutdown); err != nil {
			return err
		}
		if err := <-result; !errors.Is(err, http.ErrServerClosed) {
			return err
		}
		return nil
	}
}

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}
