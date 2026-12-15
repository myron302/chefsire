import test from "node:test";
import assert from "node:assert/strict";
import {createExecutionEngine} from "./che13-reviewed-226-engine.mjs";

test("rejects synthetic manifest and refuses to use supplied client", () => {
  let touched=false;
  assert.throws(()=>createExecutionEngine({
    manifestBytes:Buffer.from(JSON.stringify({chunks:[97,99,30],marker:"private-input"})),
    schemaBytes:Buffer.from("synthetic"), preflight:{}, before:{}, ratios:[],
    target:{host:"fixture.invalid",database:"fixture",role:"limited",port:5432,address:"127.0.0.1",identity:"fixture"},
    authorize:async()=>{touched=true;return true;},
    verifyApplied:async()=>true,verifyConnection:async()=>true,
  }),{message:"226 engine: configuration or exact scope pins rejected"});
  assert.equal(touched,false);
});
test("does not expose independent executor without injected authorization wiring",()=>{
  assert.throws(()=>createExecutionEngine({
    authorize:null,verifyApplied:null,verifyConnection:null,
  }),{message:"226 engine: configuration or exact scope pins rejected"});
});
