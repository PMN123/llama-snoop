# Llama Snoop

Watch generation speed, input evaluation, waiting requests and KV cache usage
on a local llama.cpp server. Two independently scaled charts keep the last
60 samples in the browser tab. Pause the display to inspect a spike.

## Try the simulated workload

Use Node.js 22.18 or newer. There are no package dependencies to install.

```sh
node server.js
```

Open [127.0.0.1:4766](http://127.0.0.1:4766/). The **SIMULATED DEMO** banner
identifies generated data. You can explore the dashboard offline without
running a model. The demo makes no requests to a model server.

## Read local metrics

If you already run a llama.cpp server that exposes Prometheus text at
`/metrics`, stop the demo and restart the dashboard with its metrics port.
For example, if that server listens on port 8080, run

```sh
LLAMA_METRICS_PORT=8080 node server.js
```

Reopen the same dashboard URL. **LOCAL METRICS** indicates a successful
read. The browser polls every two seconds after the previous response.
Each tab polls independently. Stop with Control-C.

The server listens on IPv4 loopback only. Its optional upstream request is
a GET to `127.0.0.1` at the configured port and fixed path `/metrics`.
It does not follow redirects or send authentication headers. The dashboard
retains only numeric values from eight [aggregate series](server.js).
It never enumerates processes, inspects sessions, reads logs or stores charts
on disk.

### Reading the charts

- Generation and input rates are the server's reported tokens per second.
  They can stay constant between updates of the underlying counters.
- Token totals are cumulative server counters. They can reset on restart.
- The cache indicator is occupancy. It does not measure cache hits.
- A dash means the endpoint omitted that field. The parser accepts only
  unlabeled numeric lines matching its allowlist. Protected endpoints,
  redirects, malformed or oversized responses and unsupported metric formats
  show **UNAVAILABLE** when no usable sample can be read.

## Test offline

```sh
node --test test.js
```

The tests use fabricated Prometheus lines and in-memory HTTP and browser
objects. They exercise the demo, aggregate filtering, error states, host
checks and chart rendering without opening a socket.
