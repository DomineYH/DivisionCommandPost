import { EventEmitter } from "node:events";
import { expect, test, type Page, type Response } from "@playwright/test";
import { Recorder } from "./leak";

// 수집기 자체의 안전망(계획 §3.4 변이 M7). 브라우저 없이 가짜 페이지에 응답 사건을 넣어 결정적으로 본다.
// 본문을 읽지 못했는데 요청이 실패하지 않았다면(누가 본문을 버렸다) 빈 표면으로 넘기지 않고 판정에서 실패해야 한다.
// 요청이 취소된 응답(이동 중 취소된 미리 가져오기 등)만 「취소된 본문」으로 센다. 표지는 쓰지 않는다.
const fakePage = () => new EventEmitter() as unknown as Page & EventEmitter;
const lostBody = (failure: { errorText: string } | null) =>
  ({
    url: () => "http://127.0.0.1/probe",
    status: () => 200,
    allHeaders: async () => ({ "content-type": "text/plain" }),
    body: async () => {
      throw new Error("Protocol error (Network.getResponseBody): No resource with given identifier found");
    },
    request: () => ({ failure: () => failure }),
  }) as unknown as Response;

test("a response whose body cannot be read while its request did not fail is a collection failure, not an empty surface", async () => {
  const page = fakePage();
  const rec = new Recorder(page);
  page.emit("response", lostBody(null));
  await rec.settled();
  expect(rec.failures).toHaveLength(1);
  expect(rec.failures[0]).toContain("No resource with given identifier");
  expect(rec.abortedBodies).toBe(0);
  await expect(rec.snapshot(page, {} as never)).rejects.toThrow(/^수집 실패: /);
});

test("a response whose request was aborted counts as an aborted body and is not a failure", async () => {
  const page = fakePage();
  const rec = new Recorder(page);
  page.emit("response", lostBody({ errorText: "net::ERR_ABORTED" }));
  await rec.settled();
  expect(rec.failures).toEqual([]);
  expect(rec.abortedBodies).toBe(1);
});
