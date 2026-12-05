import assert from "node:assert/strict";
import { preserveRegisterScroll, registerTransitionKey } from "./register-transition.ts";

assert.equal(registerTransitionKey("/dashboard/pipeline/aaaaaaaa-bbbb"), "/dashboard/pipeline");
assert.equal(registerTransitionKey("/dashboard/clients/yvonne%20botchway%7C"), "/dashboard/clients");
assert.equal(registerTransitionKey("/dashboard/pipeline/reports"), "/dashboard/pipeline/reports");
assert.equal(registerTransitionKey("/dashboard/finance"), "/dashboard/finance");
assert.equal(preserveRegisterScroll("/dashboard/pipeline", "/dashboard/pipeline/a", true), true);
assert.equal(preserveRegisterScroll("/dashboard/pipeline/a", "/dashboard/pipeline/b", true), true);
assert.equal(preserveRegisterScroll("/dashboard/pipeline", "/dashboard/pipeline/a", false), false);
assert.equal(preserveRegisterScroll("/dashboard/pipeline", "/dashboard/pipeline/reports", true), false);
assert.equal(preserveRegisterScroll("/dashboard/pipeline", "/dashboard/finance", true), false);
