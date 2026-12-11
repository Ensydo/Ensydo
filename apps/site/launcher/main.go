// The site image's entrypoint (apps/site/Dockerfile; Aq2zw1u5): the image has no shell, so this
// starts what runs in it. Caddy always; wireproxy (userspace WireGuard) only with
// ENSYDO_STATS_WIREGUARD and ENSYDO_STATS_TARGET (Umami's host:port at the tunnel's other end)
// set, the tunnel to Umami that Caddy's /stats/* goes through
// (Caddyfile). The site depends on Caddy alone: when Caddy ends, so does the container; when
// wireproxy ends (a bad config, a crash), it starts again after a pause and the site keeps
// serving, only /stats fails meanwhile.
package main

import (
	"encoding/base64"
	"fmt"
	"os"
	"os/exec"
	"os/signal"
	"strings"
	"syscall"
	"time"
)

const (
	caddyBin     = "/usr/bin/caddy"
	wireproxyBin = "/usr/bin/wireproxy"
	// Where wireproxy listens for Caddy
	localStats = "127.0.0.1:3001"
)

func main() {
	signals := make(chan os.Signal, 1)
	signal.Notify(signals, syscall.SIGTERM, syscall.SIGINT)

	stop := make(chan struct{})
	// Base64 on one line or wrapped (no -w0): every space and line break goes.
	if wg := strings.Join(strings.Fields(os.Getenv("ENSYDO_STATS_WIREGUARD")), ""); wg != "" {
		if conf, err := wireproxyConfig(wg, os.Getenv("ENSYDO_STATS_TARGET")); err != nil {
			fmt.Fprintln(os.Stderr, "launcher: stats tunnel off:", err)
		} else {
			go keepRunning(conf, stop)
		}
	}

	caddy := exec.Command(caddyBin, "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile")
	caddy.Stdout, caddy.Stderr = os.Stdout, os.Stderr
	if err := caddy.Start(); err != nil {
		fmt.Fprintln(os.Stderr, "launcher: caddy:", err)
		os.Exit(1)
	}
	done := make(chan error, 1)
	go func() { done <- caddy.Wait() }()

	select {
	case sig := <-signals:
		close(stop)
		_ = caddy.Process.Signal(sig)
		<-done
		os.Exit(0)
	case err := <-done:
		close(stop)
		fmt.Fprintln(os.Stderr, "launcher: caddy ended:", err)
		os.Exit(1)
	}
}

// wireproxyConfig writes the WireGuard config (base64 of a wg-quick file, as the
// WireGuard server generates it for its peer) and wireproxy's own, which forwards localStats to the target.
// Returns the path of wireproxy's config.
func wireproxyConfig(encoded, target string) (string, error) {
	wg, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return "", fmt.Errorf("ENSYDO_STATS_WIREGUARD is not base64: %w", err)
	}
	if target == "" {
		return "", fmt.Errorf("ENSYDO_STATS_TARGET (Umami's host:port through the tunnel) is not set")
	}
	if err := os.WriteFile("/tmp/stats-wg.conf", wg, 0o600); err != nil {
		return "", err
	}
	conf := fmt.Sprintf("WGConfig = /tmp/stats-wg.conf\n\n[TCPClientTunnel]\nBindAddress = %s\nTarget = %s\n", localStats, target)
	if err := os.WriteFile("/tmp/stats-wireproxy.conf", []byte(conf), 0o600); err != nil {
		return "", err
	}
	return "/tmp/stats-wireproxy.conf", nil
}

// keepRunning runs wireproxy until stop, starting it again a while after it ends.
func keepRunning(conf string, stop <-chan struct{}) {
	pause := 5 * time.Second
	for {
		cmd := exec.Command(wireproxyBin, "--config", conf)
		cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
		started := time.Now()
		if err := cmd.Start(); err != nil {
			fmt.Fprintln(os.Stderr, "launcher: wireproxy:", err)
		} else {
			ended := make(chan error, 1)
			go func() { ended <- cmd.Wait() }()
			select {
			case <-stop:
				_ = cmd.Process.Signal(syscall.SIGTERM)
				return
			case err := <-ended:
				fmt.Fprintln(os.Stderr, "launcher: wireproxy ended, the site keeps serving:", err)
			}
		}
		// Ran a while: a fresh start; else wait longer each time, up to five minutes.
		if time.Since(started) > 10*time.Minute {
			pause = 5 * time.Second
		} else if pause < 5*time.Minute {
			pause *= 2
		}
		select {
		case <-stop:
			return
		case <-time.After(pause):
		}
	}
}
