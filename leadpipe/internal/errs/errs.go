// Package errs содержит контрактные ошибки leadpipe (раздел 5.3).
package errs

import "errors"

var (
	ErrRobots        = errors.New("robots disallowed")
	ErrBlocked       = errors.New("host blocked request")
	ErrNotFound      = errors.New("not found")
	ErrDisabled      = errors.New("feature disabled")
	ErrOutsideWindow = errors.New("outside scrape window")
	ErrParked        = errors.New("host parked")
)
