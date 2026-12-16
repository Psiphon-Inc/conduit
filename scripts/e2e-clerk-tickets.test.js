const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const scriptPath = path.join(__dirname, "e2e-clerk-tickets.mjs");
const TEST_SECRET_KEY = "sk_test_synthetic_not_a_real_key";
const TEST_DOMAIN = "example.test";

const tempDirs = [];
const servers = [];

afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
        fs.rmSync(dir, { recursive: true, force: true });
    }
    for (const server of servers.splice(0)) {
        await new Promise((resolve) => server.close(resolve));
    }
});

async function startStubClerkServer(options = {}) {
    const requests = [];
    let userSeq = 0;
    let tokenSeq = 0;

    const server = http.createServer((req, res) => {
        const chunks = [];
        req.on("data", (chunk) => chunks.push(chunk));
        req.on("end", () => {
            const rawBody = Buffer.concat(chunks).toString("utf8");
            const body = rawBody ? JSON.parse(rawBody) : null;
            requests.push({
                method: req.method,
                url: req.url,
                auth: req.headers.authorization,
                body,
            });

            if (req.headers.authorization !== `Bearer ${TEST_SECRET_KEY}`) {
                res.writeHead(401, { "Content-Type": "application/json" });
                res.end(JSON.stringify({ errors: [{ message: "unauthorized" }] }));
                return;
            }

            if (req.method === "POST" && req.url === "/v1/users") {
                userSeq += 1;
                if (options.failUserOnCall === userSeq) {
                    res.writeHead(500, { "Content-Type": "application/json" });
                    res.end(JSON.stringify({ error: "boom" }));
                    return;
                }
                res.writeHead(200, { "Content-Type": "application/json" });
                res.end(JSON.stringify({ id: `user_test_${userSeq}` }));
                return;
            }

            if (req.method === "POST" && req.url === "/v1/sign_in_tokens") {
                tokenSeq += 1;
                res.writeHead(200, { "Content-Type": "application/json" });
                res.end(
                    JSON.stringify({
                        id: `sign_in_token_${tokenSeq}`,
                        token: `ticket_value_${tokenSeq}`,
                    }),
                );
                return;
            }

            if (
                req.method === "POST" &&
                /^\/v1\/sign_in_tokens\/[^/]+\/revoke$/.test(req.url)
            ) {
                const status = options.revokeStatus ?? 200;
                res.writeHead(status, { "Content-Type": "application/json" });
                res.end(JSON.stringify({ status: "revoked" }));
                return;
            }

            if (req.method === "DELETE" && /^\/v1\/users\/[^/]+$/.test(req.url)) {
                const status = options.deleteStatus ?? 200;
                res.writeHead(status, { "Content-Type": "application/json" });
                res.end(JSON.stringify({ deleted: status === 200 }));
                return;
            }

            res.writeHead(404);
            res.end();
        });
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    servers.push(server);
    const { port } = server.address();
    return { baseUrl: `http://127.0.0.1:${port}`, requests };
}

function makeTempDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "e2e-clerk-tickets-"));
    tempDirs.push(dir);
    return dir;
}

function runScript(args, env) {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [scriptPath, ...args], {
            env: { PATH: process.env.PATH, ...env },
        });
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk) => {
            stdout += chunk.toString("utf8");
        });
        child.stderr.on("data", (chunk) => {
            stderr += chunk.toString("utf8");
        });
        child.on("error", reject);
        child.on("close", (status) => {
            resolve({ status, stdout, stderr });
        });
    });
}

describe("e2e-clerk-tickets.mjs", () => {
    test("mints disposable users and single-use tickets, then revokes and deletes on cleanup", async () => {
        const clerk = await startStubClerkServer();
        const dir = makeTempDir();
        const stateFile = path.join(dir, "state.json");
        const outFile = path.join(dir, "tickets.json");

        const mint = await runScript(
            [
                "mint",
                "--slots",
                "current_account,purchase",
                "--prefix",
                "ci123",
                "--expires-in",
                "7200",
                "--state-file",
                stateFile,
                "--out-file",
                outFile,
            ],
            {
                CONDUIT_E2E_CLERK_SECRET_KEY: TEST_SECRET_KEY,
                CONDUIT_E2E_CLERK_EMAIL_DOMAIN: TEST_DOMAIN,
                CONDUIT_E2E_CLERK_API_BASE_URL: clerk.baseUrl,
            },
        );

        expect(mint.status).toBe(0);
        // Never print secret keys or minted ticket values to stdout/stderr.
        expect(mint.stdout + mint.stderr).not.toContain(TEST_SECRET_KEY);
        expect(mint.stdout + mint.stderr).not.toContain("ticket_value_");

        const tickets = JSON.parse(fs.readFileSync(outFile, "utf8"));
        expect(tickets).toEqual({
            slots: {
                current_account: "ticket_value_1",
                purchase: "ticket_value_2",
            },
        });
        expect(fs.statSync(outFile).mode & 0o777).toBe(0o600);
        expect(fs.statSync(stateFile).mode & 0o777).toBe(0o600);

        const userPosts = clerk.requests.filter(
            (r) => r.method === "POST" && r.url === "/v1/users",
        );
        expect(userPosts).toHaveLength(2);
        for (const req of userPosts) {
            expect(req.body.skip_password_requirement).toBe(true);
            expect(req.body.email_address).toHaveLength(1);
            const email = req.body.email_address[0];
            expect(email).toMatch(
                /^ci123-[a-z0-9]+-[0-9a-f]{12}@example\.test$/,
            );
            expect(email).not.toContain("+");
            expect(email).not.toContain("clerk_test");
        }

        const tokenPosts = clerk.requests.filter(
            (r) => r.method === "POST" && r.url === "/v1/sign_in_tokens",
        );
        expect(tokenPosts).toEqual([
            expect.objectContaining({
                body: { user_id: "user_test_1", expires_in_seconds: 7200 },
            }),
            expect.objectContaining({
                body: { user_id: "user_test_2", expires_in_seconds: 7200 },
            }),
        ]);

        const cleanup = await runScript(
            ["cleanup", "--state-file", stateFile],
            {
                CONDUIT_E2E_CLERK_SECRET_KEY: TEST_SECRET_KEY,
                CONDUIT_E2E_CLERK_API_BASE_URL: clerk.baseUrl,
            },
        );
        expect(cleanup.status).toBe(0);
        expect(fs.existsSync(stateFile)).toBe(false);
        expect(
            clerk.requests.filter((r) => r.url.endsWith("/revoke")),
        ).toHaveLength(2);
        expect(
            clerk.requests.filter((r) => r.method === "DELETE"),
        ).toHaveLength(2);
    });

    test("treats already-consumed tokens (400) and already-deleted users (404) as clean", async () => {
        const clerk = await startStubClerkServer({
            revokeStatus: 400,
            deleteStatus: 404,
        });
        const dir = makeTempDir();
        const stateFile = path.join(dir, "state.json");
        const outFile = path.join(dir, "tickets.json");

        const mint = await runScript(
            [
                "mint",
                "--slots",
                "purchase",
                "--state-file",
                stateFile,
                "--out-file",
                outFile,
            ],
            {
                CONDUIT_E2E_CLERK_SECRET_KEY: TEST_SECRET_KEY,
                CONDUIT_E2E_CLERK_EMAIL_DOMAIN: TEST_DOMAIN,
                CONDUIT_E2E_CLERK_API_BASE_URL: clerk.baseUrl,
            },
        );
        expect(mint.status).toBe(0);

        const cleanup = await runScript(
            ["cleanup", "--state-file", stateFile],
            {
                CONDUIT_E2E_CLERK_SECRET_KEY: TEST_SECRET_KEY,
                CONDUIT_E2E_CLERK_API_BASE_URL: clerk.baseUrl,
            },
        );
        expect(cleanup.status).toBe(0);
        expect(fs.existsSync(stateFile)).toBe(false);
    });

    test("persists partial state when a later slot fails so cleanup removes earlier users", async () => {
        const clerk = await startStubClerkServer({ failUserOnCall: 2 });
        const dir = makeTempDir();
        const stateFile = path.join(dir, "state.json");
        const outFile = path.join(dir, "tickets.json");

        const mint = await runScript(
            [
                "mint",
                "--slots",
                "first,second",
                "--state-file",
                stateFile,
                "--out-file",
                outFile,
            ],
            {
                CONDUIT_E2E_CLERK_SECRET_KEY: TEST_SECRET_KEY,
                CONDUIT_E2E_CLERK_EMAIL_DOMAIN: TEST_DOMAIN,
                CONDUIT_E2E_CLERK_API_BASE_URL: clerk.baseUrl,
            },
        );
        expect(mint.status).toBe(1);
        expect(fs.existsSync(stateFile)).toBe(true);
        expect(fs.existsSync(outFile)).toBe(false);

        const cleanup = await runScript(
            ["cleanup", "--state-file", stateFile],
            {
                CONDUIT_E2E_CLERK_SECRET_KEY: TEST_SECRET_KEY,
                CONDUIT_E2E_CLERK_API_BASE_URL: clerk.baseUrl,
            },
        );
        expect(cleanup.status).toBe(0);
        expect(
            clerk.requests.map((r) => `${r.method} ${r.url}`),
        ).toContain("POST /v1/sign_in_tokens/sign_in_token_1/revoke");
        expect(
            clerk.requests.map((r) => `${r.method} ${r.url}`),
        ).toContain("DELETE /v1/users/user_test_1");
    });

    test("refuses live Clerk keys and non-https non-loopback API URLs", async () => {
        const clerk = await startStubClerkServer();
        const dir = makeTempDir();
        const stateFile = path.join(dir, "state.json");
        const outFile = path.join(dir, "tickets.json");

        const liveKey = await runScript(
            [
                "mint",
                "--slots",
                "purchase",
                "--state-file",
                stateFile,
                "--out-file",
                outFile,
            ],
            {
                CONDUIT_E2E_CLERK_SECRET_KEY: "sk_live_not_allowed",
                CONDUIT_E2E_CLERK_EMAIL_DOMAIN: TEST_DOMAIN,
                CONDUIT_E2E_CLERK_API_BASE_URL: clerk.baseUrl,
            },
        );
        expect(liveKey.status).toBe(1);
        expect(liveKey.stderr).toContain("sk_test_");
        expect(clerk.requests).toHaveLength(0);

        const badUrl = await runScript(
            [
                "mint",
                "--slots",
                "purchase",
                "--state-file",
                stateFile,
                "--out-file",
                outFile,
            ],
            {
                CONDUIT_E2E_CLERK_SECRET_KEY: TEST_SECRET_KEY,
                CONDUIT_E2E_CLERK_EMAIL_DOMAIN: TEST_DOMAIN,
                CONDUIT_E2E_CLERK_API_BASE_URL: "http://clerk.example.test",
            },
        );
        expect(badUrl.status).toBe(1);
        expect(badUrl.stderr).toContain("https");
    });
});
