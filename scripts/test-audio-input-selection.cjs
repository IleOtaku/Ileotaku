"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const vm = require("node:vm");
const src = fs.readFileSync("lib/audioInput.ts", "utf8");
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const mod = { exports: {} };
let devices = [];
let nextGets = [];
const closed = [];
function stream(device) {
  return {
    getAudioTracks() { return [{ getSettings: () => ({ deviceId: device }) }]; },
    getTracks() { return [{ stop: () => closed.push(device) }]; },
  };
}
const navigator = { mediaDevices: {
  enumerateDevices: async () => devices,
  async getUserMedia(constraints) {
    const id = constraints.audio.deviceId?.exact || "default";
    nextGets.push(id);
    if (id === "unavailable") throw new Error("Device disconnected");
    return stream(id);
  },
  addEventListener() {},
  removeEventListener() {},
}};
const context = vm.createContext({ module: mod, exports: mod.exports, navigator, console });
vm.runInContext(js, context);
const { preferredExternalMicrophone, acquirePreferredMicrophone } = mod.exports;
const mic = (label, deviceId) => ({kind: "audioinput", label, deviceId});
(async () => {
  assert.equal(preferredExternalMicrophone([mic("Built-in Microphone","builtin")]), null);
  assert.equal(preferredExternalMicrophone([
    mic("Built-in Microphone","builtin"),
    mic("Jabra Bluetooth Headset","jabra"),
  ]).deviceId, "jabra");
  assert.equal(preferredExternalMicrophone([
    mic("default (Built-in Microphone)","default"),
    mic("USB Microphone","usb"),
  ]).deviceId, "usb");
  assert.equal(preferredExternalMicrophone([
    mic("AirPods Pro","airpods"),
    mic("USB Headset Microphone","usb"),
  ]).deviceId, "usb", "Prefer wired fidelity over Bluetooth when both exist.");
  devices = [mic("Built-in Microphone","builtin"),mic("AirPods Pro","airpods")];
  const headset = await acquirePreferredMicrophone("voice");
  assert.equal(headset.getAudioTracks()[0].getSettings().deviceId, "airpods");
  assert.deepEqual(nextGets, ["airpods"]);
  nextGets = [];
  devices = [mic("USB Mic","unavailable"), mic("Built-in Microphone","builtin")];
  const fallback = await acquirePreferredMicrophone("call");
  assert.equal(fallback.getAudioTracks()[0].getSettings().deviceId, "default");
  assert.deepEqual(nextGets, ["unavailable", "default"]);
  nextGets = [];
  devices = [mic("","default")];
  let round = 0;
  navigator.mediaDevices.enumerateDevices = async () => {
    round++;
    return round === 1 ? [mic("","default")] : [mic("USB Audio Interface","usb")];
  };
  const upgraded = await acquirePreferredMicrophone("voice");
  assert.equal(upgraded.getAudioTracks()[0].getSettings().deviceId,"usb");
  assert.deepEqual(nextGets, ["default","usb"]);
  assert.ok(closed.includes("default"));
  console.log("Headset priority, device fallback and post-permission discovery tests passed.");
})().catch(err=>{console.error(err);process.exitCode=1;});
