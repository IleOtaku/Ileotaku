"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const ts = require("typescript");

const source = fs.readFileSync("lib/superAdminAppointments.ts", "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const mod = new Module("super-admin-appointments-tests", module);
mod.filename = "super-admin-appointments-tests.js";
mod.paths = module.paths;
mod._compile(compiled, mod.filename);

const { isPrimaryAdministrator, isAppointableSubAdmin,
  isAppointedSuperAdmin, canManageSuperAppointments } = mod.exports;

const primary = { isAdmin: true };
const founderSub = { isAdmin: true, isFounder: true, adminType: "sub" };
const ordinarySub = { isAdmin: true, adminType: "sub" };
const founderSuper = { isAdmin: true, isFounder: true, adminType: "super" };
const appointedSuper = { isAdmin: true, adminType: "super" };
const regularUser = { isAdmin: false, isFounder: true, adminType: "sub" };

assert.equal(isPrimaryAdministrator(primary), true, "the original primary administrator must stay protected");
assert.equal(isPrimaryAdministrator(founderSub), false, "a Founder badge must NOT make a sub-admin immutable");
assert.equal(isAppointableSubAdmin(founderSub), true, "Founder-badged sub-admins are eligible");
assert.equal(isAppointableSubAdmin(ordinarySub), true, "ordinary sub-admins are eligible");
assert.equal(isAppointableSubAdmin(primary), false);
assert.equal(isAppointableSubAdmin(regularUser), false);
assert.equal(isAppointedSuperAdmin(founderSuper), true, "Founder seats count toward the two-seat cap");
assert.equal(isAppointedSuperAdmin(appointedSuper), true);
assert.equal(isAppointedSuperAdmin(primary), false);
assert.equal([primary, founderSuper, appointedSuper].filter(isAppointedSuperAdmin).length, 2);
assert.equal(canManageSuperAppointments(primary), true);
assert.equal(canManageSuperAppointments(founderSuper), true);
assert.equal(canManageSuperAppointments(founderSub), false);
assert.equal(canManageSuperAppointments(ordinarySub), false);
assert.equal(canManageSuperAppointments(appointedSuper), false);
console.log("Founder/admin role separation, immutable primary role and two-seat cap verified.");
