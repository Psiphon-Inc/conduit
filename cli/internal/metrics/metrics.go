/*
 * Copyright (c) 2026, Psiphon Inc.
 * All rights reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 */

// Package metrics provides Prometheus metrics for the Conduit service
package metrics

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"time"

	"github.com/Psiphon-Inc/conduit/cli/internal/logging"
	"github.com/Psiphon-Labs/psiphon-tunnel-core/psiphon/common/buildinfo"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/collectors"
	"github.com/prometheus/client_golang/prometheus/promhttp"
)

const namespace = "conduit"

// Metrics holds all Prometheus metrics for the Conduit service
type Metrics struct {
	// Gauges
	Announcing         prometheus.Gauge
	ConnectingClients  prometheus.Gauge
	ConnectedClients   prometheus.Gauge
	IsLive             prometheus.Gauge
	MaxCommonClients   prometheus.Gauge
	MaxPersonalClients prometheus.Gauge
	BandwidthLimit     prometheus.Gauge
	BytesUploaded      prometheus.Gauge
	BytesDownloaded    prometheus.Gauge
	RegionBytesUp      *prometheus.GaugeVec
	RegionBytesDown    *prometheus.GaugeVec
	RegionConnecting   *prometheus.GaugeVec
	RegionConnected    *prometheus.GaugeVec

	// Info
	BuildInfo *prometheus.GaugeVec

	registry *prometheus.Registry
	server   *http.Server
}

// GaugeFuncs holds functions that compute metrics at scrape time
type GaugeFuncs struct {
	GetUptimeSeconds func() float64
	GetIdleSeconds   func() float64
}

// New creates a new Metrics instance with all metrics registered
func New(gaugeFuncs GaugeFuncs) *Metrics {
	registry := prometheus.NewRegistry()

	// Add standard Go metrics
	registerCollector(collectors.NewGoCollector(), registry)
	registerCollector(
		collectors.NewProcessCollector(collectors.ProcessCollectorOpts{}),
		registry,
	)

	m := &Metrics{
		Announcing: newGauge(
			prometheus.GaugeOpts{
				Namespace: namespace,
				Name:      "announcing",
				Help:      "Number of inproxy announcement requests in flight",
			},
			registry,
		),
		ConnectingClients: newGauge(
			prometheus.GaugeOpts{
				Namespace: namespace,
				Name:      "connecting_clients",
				Help:      "Number of clients currently connecting to the proxy",
			},
			registry,
		),
		ConnectedClients: newGauge(
			prometheus.GaugeOpts{
				Namespace: namespace,
				Name:      "connected_clients",
				Help:      "Number of clients currently connected to the proxy",
			},
			registry,
		),
		IsLive: newGauge(
			prometheus.GaugeOpts{
				Namespace: namespace,
				Name:      "is_live",
				Help:      "Whether the service is connected to the Psiphon broker (1 = connected, 0 = disconnected)",
			},
			registry,
		),
		MaxCommonClients: newGauge(
			prometheus.GaugeOpts{
				Namespace: namespace,
				Name:      "max_common_clients",
				Help:      "Maximum number of common proxy clients allowed",
			},
			registry,
		),
		MaxPersonalClients: newGauge(
			prometheus.GaugeOpts{
				Namespace: namespace,
				Name:      "max_personal_clients",
				Help:      "Maximum number of personal proxy clients allowed",
			},
			registry,
		),
		BandwidthLimit: newGauge(
			prometheus.GaugeOpts{
				Namespace: namespace,
				Name:      "bandwidth_limit_bytes_per_second",
				Help:      "Configured per-client bandwidth limit in bytes per second, in each direction (0 = unlimited)",
			},
			registry,
		),
		BytesUploaded: newGauge(
			prometheus.GaugeOpts{
				Namespace: namespace,
				Name:      "bytes_uploaded",
				Help:      "Total number of bytes uploaded through the proxy",
			},
			registry,
		),
		BytesDownloaded: newGauge(
			prometheus.GaugeOpts{
				Namespace: namespace,
				Name:      "bytes_downloaded",
				Help:      "Total number of bytes downloaded through the proxy",
			},
			registry,
		),
		RegionBytesUp: newGaugeVec(
			prometheus.GaugeOpts{
				Namespace: namespace,
				Name:      "region_bytes_uploaded",
				Help:      "Accumulated uploaded bytes by region and scope from InproxyProxyActivity deltas",
			},
			[]string{"scope", "region"},
			registry,
		),
		RegionBytesDown: newGaugeVec(
			prometheus.GaugeOpts{
				Namespace: namespace,
				Name:      "region_bytes_downloaded",
				Help:      "Accumulated downloaded bytes by region and scope from InproxyProxyActivity deltas",
			},
			[]string{"scope", "region"},
			registry,
		),
		RegionConnecting: newGaugeVec(
			prometheus.GaugeOpts{
				Namespace: namespace,
				Name:      "region_connecting_clients",
				Help:      "Latest connecting clients by region and scope from InproxyProxyActivity notices",
			},
			[]string{"scope", "region"},
			registry,
		),
		RegionConnected: newGaugeVec(
			prometheus.GaugeOpts{
				Namespace: namespace,
				Name:      "region_connected_clients",
				Help:      "Latest connected clients by region and scope from InproxyProxyActivity notices",
			},
			[]string{"scope", "region"},
			registry,
		),
		BuildInfo: newGaugeVec(
			prometheus.GaugeOpts{
				Namespace: namespace,
				Name:      "build_info",
				Help:      "Build information about the Conduit service",
			},
			[]string{"build_repo", "build_rev", "go_version", "values_rev"},
			registry,
		),
		registry: registry,
	}

	// Create GaugeFunc metrics (computed at scrape time)
	newGaugeFunc(
		prometheus.GaugeOpts{
			Namespace: namespace,
			Name:      "uptime_seconds",
			Help:      "Number of seconds since the service started",
		},
		gaugeFuncs.GetUptimeSeconds,
		registry,
	)
	newGaugeFunc(
		prometheus.GaugeOpts{
			Namespace: namespace,
			Name:      "idle_seconds",
			Help:      "Number of seconds the proxy has been idle (0 connecting and 0 connected clients)",
		},
		gaugeFuncs.GetIdleSeconds,
		registry,
	)

	// Set build info

	buildInfo := buildinfo.GetBuildInfo()
	m.BuildInfo.
		WithLabelValues(
			buildInfo.BuildRepo,
			buildInfo.BuildRev,
			buildInfo.GoVersion,
			buildInfo.ValuesRev).
		Set(1)

	return m
}

// SetConfig sets the configuration-related metrics
func (m *Metrics) SetConfig(maxCommonClients int, maxPersonalClients int, bandwidthBytesPerSecond int) {
	m.MaxCommonClients.Set(float64(maxCommonClients))
	m.MaxPersonalClients.Set(float64(maxPersonalClients))
	m.BandwidthLimit.Set(float64(bandwidthBytesPerSecond))
}

// SetAnnouncing updates the announcing gauge
func (m *Metrics) SetAnnouncing(count int) {
	m.Announcing.Set(float64(count))
}

// SetConnectingClients updates the connecting clients gauge
func (m *Metrics) SetConnectingClients(count int) {
	m.ConnectingClients.Set(float64(count))
}

// SetConnectedClients updates the connected clients gauge
func (m *Metrics) SetConnectedClients(count int) {
	m.ConnectedClients.Set(float64(count))
}

// SetIsLive updates the live status gauge
func (m *Metrics) SetIsLive(isLive bool) {
	if isLive {
		m.IsLive.Set(1)
	} else {
		m.IsLive.Set(0)
	}
}

// SetBytesUploaded sets the bytes uploaded gauge
func (m *Metrics) SetBytesUploaded(bytes float64) {
	m.BytesUploaded.Set(bytes)
}

// SetBytesDownloaded sets the bytes downloaded gauge
func (m *Metrics) SetBytesDownloaded(bytes float64) {
	m.BytesDownloaded.Set(bytes)
}

// SetRegionActivity sets accumulated per-region activity metrics.
func (m *Metrics) SetRegionActivity(scope, region string, bytesUp, bytesDown, connectingClients, connectedClients int64) {
	m.RegionBytesUp.WithLabelValues(scope, region).Set(float64(bytesUp))
	m.RegionBytesDown.WithLabelValues(scope, region).Set(float64(bytesDown))
	m.RegionConnecting.WithLabelValues(scope, region).Set(float64(connectingClients))
	m.RegionConnected.WithLabelValues(scope, region).Set(float64(connectedClients))
}

// StartServer starts the HTTP server for Prometheus metrics
func (m *Metrics) StartServer(addr string) error {
	mux := http.NewServeMux()
	mux.Handle("/metrics", promhttp.HandlerFor(m.registry, promhttp.HandlerOpts{
		EnableOpenMetrics: true,
	}))

	m.server = &http.Server{
		Addr:         addr,
		Handler:      mux,
		ReadTimeout:  10 * time.Second,
		WriteTimeout: 10 * time.Second,
		IdleTimeout:  10 * time.Second,
		TLSConfig:    nil,
	}

	// Create a listener to verify the port is available before starting the server
	listener, err := net.Listen("tcp", addr)
	if err != nil {
		return fmt.Errorf("failed to bind to %s: %w", addr, err)
	}

	// Start server in background with the pre-created listener
	go func() {
		if err := m.server.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			logging.Printf("[ERROR] Metrics server error: %v\n", err)
		}
	}()

	return nil
}

// Shutdown gracefully shuts down the metrics server
func (m *Metrics) Shutdown(ctx context.Context) error {
	if m.server != nil {
		return m.server.Shutdown(ctx)
	}

	return nil
}
