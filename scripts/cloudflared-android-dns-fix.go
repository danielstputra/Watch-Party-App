package main

import (
	"context"
	"net"
	"os"
	"strings"
	"time"
)

func init() {
	// On unrooted Android, /etc/resolv.conf does not exist, causing Go's default
	// DNS resolver to dial [::1]:53 and fail with "connection refused".
	// Mutating net.DefaultResolver IN PLACE ensures packages that captured
	// net.DefaultResolver.LookupSRV / LookupIPAddr method values during init()
	// (such as edgediscovery/allregions) also use these DNS servers.
	servers := loadAndroidDnsServers()
	dialer := &net.Dialer{Timeout: 5 * time.Second}

	net.DefaultResolver.PreferGo = true
	net.DefaultResolver.Dial = func(ctx context.Context, network, _ string) (net.Conn, error) {
		var lastErr error
		proto := "udp"
		if strings.HasPrefix(network, "tcp") {
			proto = "tcp"
		}
		for _, server := range servers {
			conn, err := dialer.DialContext(ctx, proto, server)
			if err == nil {
				return conn, nil
			}
			lastErr = err
		}
		return nil, lastErr
	}
}

func loadAndroidDnsServers() []string {
	defaults := []string{
		"1.1.1.1:53",
		"1.0.0.1:53",
		"8.8.8.8:53",
		"8.8.4.4:53",
		"9.9.9.9:53",
	}
	seen := make(map[string]struct{}, 12)
	var list []string

	add := func(raw string) {
		s := strings.TrimSpace(raw)
		if s == "" {
			return
		}
		// Skip loopback resolvers (Android has no DNS daemon on port 53)
		if strings.HasPrefix(s, "127.") || strings.HasPrefix(s, "::1") || strings.HasPrefix(s, "[::1]") {
			return
		}
		if _, _, err := net.SplitHostPort(s); err != nil {
			if strings.Contains(s, ":") {
				s = "[" + s + "]:53"
			} else {
				s = s + ":53"
			}
		}
		if _, ok := seen[s]; !ok {
			seen[s] = struct{}{}
			list = append(list, s)
		}
	}

	if env := os.Getenv("LDR_DNS_SERVERS"); env != "" {
		for _, entry := range strings.Split(env, ",") {
			add(entry)
		}
	}
	for _, d := range defaults {
		add(d)
	}
	return list
}
