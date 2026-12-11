import test from "node:test";
import assert from "node:assert/strict";
import {
  homeMetricHref, pipelineGroupHref, complaintRecordHref,
  pipelineStageFilter, pipelineBalanceFilter, matchesPipelineBalance,
} from "../src/lib/palmstead/home-drilldown.ts";

test("Home figures lead to the live route names and preserve each filter",()=>{
  assert.equal(homeMetricHref("leads"),"/dashboard/pipeline?view=register");
  assert.equal(homeMetricHref("fully-paid"),"/dashboard/pipeline?balance=fully-paid");
  assert.equal(homeMetricHref("outstanding"),"/dashboard/pipeline?balance=outstanding");
  assert.equal(homeMetricHref("complaints"),"/dashboard/default/insights?metric=complaints");
});
test("category links lead to Company Leads, a named person's filter or a specific stage",()=>{
  assert.equal(pipelineGroupHref("team","company"),"/dashboard/company-leads");
  assert.equal(pipelineGroupHref("team","worker+test A"),"/dashboard/pipeline?agent=worker%2Btest+A");
  assert.equal(pipelineGroupHref("stages","2A"),"/dashboard/pipeline?stage=2A");
  assert.equal(pipelineGroupHref("stages","Lost"),"/dashboard/pipeline?stage=Lost");
  assert.equal(pipelineGroupHref("stages","not a stage"),"/dashboard/pipeline");
  assert.equal(complaintRecordHref("complaint#42"),"/dashboard/complaints?complaint=complaint%2342");
});
test("payment filters use the contract and paid amounts, not the pipeline stage",()=>{
  const rows = [[350,0],[350,100],[350,350],[350,400],[0,0]];
  const keep=(key)=>rows.filter(([total,paid])=>matchesPipelineBalance(pipelineBalanceFilter(key),total,paid));
  assert.deepEqual(keep("fully-paid"),[[350,350],[350,400]]);
  assert.deepEqual(keep("outstanding"),[[350,0],[350,100]]);
  assert.deepEqual(keep("unknown"),rows);
  assert.equal(pipelineStageFilter("1"),"1");
  assert.equal(pipelineStageFilter("1 OR 2"),"");
});
