import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { toYaml } from "../src/cli/yaml.js";

describe("toYaml", () => {
  it("emits scalars with quoted strings", () => {
    assert.equal(
      toYaml({ display_name: "simple-app", replicas: 1, enabled: true, x: null }),
      [
        'display_name: "simple-app"',
        "replicas: 1",
        "enabled: true",
        "x: null",
        "",
      ].join("\n"),
    );
  });

  it("quotes strings that would otherwise change type or structure", () => {
    assert.equal(
      toYaml({ cpu: "12", note: "a: b", hash: "#x", empty: "", literal: "true" }),
      [
        'cpu: "12"',
        'note: "a: b"',
        'hash: "#x"',
        'empty: ""',
        'literal: "true"',
        "",
      ].join("\n"),
    );
  });

  it("nests mappings by two spaces", () => {
    assert.equal(
      toYaml({ resource_pool: { name: "prod", available_zone: "cn-sh-01a" } }),
      [
        "resource_pool:",
        '  name: "prod"',
        '  available_zone: "cn-sh-01a"',
        "",
      ].join("\n"),
    );
  });

  it("emits sequences of scalars", () => {
    assert.equal(
      toYaml({ command: ["sleep", "inf"] }),
      ["command:", '  - "sleep"', '  - "inf"', ""].join("\n"),
    );
  });

  it("promotes the first key of a mapping item onto the dash", () => {
    assert.equal(
      toYaml({
        containers: [
          { name: "main", image_path: "img:1" },
          { name: "sidecar", image_path: "img:2" },
        ],
      }),
      [
        "containers:",
        '  - name: "main"',
        '    image_path: "img:1"',
        '  - name: "sidecar"',
        '    image_path: "img:2"',
        "",
      ].join("\n"),
    );
  });

  it("handles empty collections explicitly", () => {
    assert.equal(
      toYaml({ volume_mounts: [], resource_spec: {} }),
      ["volume_mounts: []", "resource_spec: {}", ""].join("\n"),
    );
  });

  it("escapes embedded quotes and newlines", () => {
    assert.equal(
      toYaml({ script: 'echo "hi"\nnext' }),
      ['script: "echo \\"hi\\"\\nnext"', ""].join("\n"),
    );
  });

  it("rejects nested sequences instead of emitting ambiguous YAML", () => {
    assert.throws(
      () => toYaml({ matrix: [["a"]] }),
      /nested YAML sequences are not supported/,
    );
  });
});
