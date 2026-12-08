import { z } from "zod";

// MarksDrive keeps a strict CSP. Zod's default JIT capability probe invokes
// `new Function`, which browsers report as a CSP violation even when caught.
z.config({ jitless: true });
