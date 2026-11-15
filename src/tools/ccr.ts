/**
 * CCR (container registry) tools.
 *
 * Reference: `sco ccr images|namespaces|builds|labels <verb>`.
 *
 * Build creation runs a real remote build, and label updates change shared
 * metadata, so both are confirm-gated.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { buildCommand } from "../cli/args.js";
import { ScoError, toScoError } from "../cli/errors.js";
import { globalFlags } from "../config.js";
import type { ToolContext } from "./context.js";
import { failureResult, runScoTool } from "./result.js";
import { mutationShape } from "./sco-flags.js";

const namespaceShape = {
  namespace: z.string().min(1).describe("CCR namespace (CLI flag -n)"),
};

const buildIdShape = {
  ...namespaceShape,
  buildId: z.string().min(1).describe("Build id"),
};

/** Every tag dimension accepted by `sco ccr labels update`. */
const LABEL_DIMENSIONS = {
  chip: "--chip",
  algorithm: "--algorithm",
  driver: "--driver",
  framework: "--framework",
  language: "--language",
  library: "--library",
  os: "--os",
  products: "--products",
} as const;

type LabelDimension = keyof typeof LABEL_DIMENSIONS;

const labelTagsShape = z
  .object({
    chip: z.array(z.string().min(1)).optional().describe("gpu, cpu or dcu"),
    algorithm: z.array(z.string().min(1)).optional(),
    driver: z.array(z.string().min(1)).optional(),
    framework: z.array(z.string().min(1)).optional(),
    language: z.array(z.string().min(1)).optional(),
    library: z.array(z.string().min(1)).optional(),
    os: z.array(z.string().min(1)).optional(),
    products: z
      .array(z.enum(["acp", "aicl", "cci", "ams"]))
      .optional()
      .describe("Sub-products the image targets"),
  })
  .describe("Tag values to set; omitted dimensions are left untouched");

export function registerCcrTools(server: McpServer, context: ToolContext): void {
  const globals = globalFlags(context.config);

  server.registerTool(
    "sco_ccr_image_list",
    {
      title: "List CCR images",
      description:
        "List container images for the account (`sco ccr images list`). Set publicOnly to inspect platform images instead of private ones.",
      inputSchema: {
        publicOnly: z
          .boolean()
          .default(false)
          .describe("List public platform images (-p)"),
      },
    },
    async (args) => {
      try {
        return await runScoTool(context, {
          argv: buildCommand(["ccr", "images", "list"], {
            flags: { ...globals, "-p": args.publicOnly },
          }),
        });
      } catch (error) {
        return failureResult(toScoError(error));
      }
    },
  );

  server.registerTool(
    "sco_ccr_namespace_list",
    {
      title: "List CCR namespaces",
      description: "List registry namespaces for the tenant (`sco ccr namespaces list`).",
      inputSchema: {},
    },
    async () => {
      try {
        return await runScoTool(context, {
          argv: buildCommand(["ccr", "namespaces", "list"], { flags: globals }),
        });
      } catch (error) {
        return failureResult(toScoError(error));
      }
    },
  );

  server.registerTool(
    "sco_ccr_namespace_get",
    {
      title: "Get a CCR namespace",
      description: "Fetch one registry namespace (`sco ccr namespaces get`).",
      inputSchema: {
        name: z.string().min(1).describe("Namespace name"),
      },
    },
    async (args) => {
      try {
        return await runScoTool(context, {
          argv: buildCommand(["ccr", "namespaces", "get"], {
            flags: globals,
            positional: [args.name],
          }),
        });
      } catch (error) {
        return failureResult(toScoError(error));
      }
    },
  );

  server.registerTool(
    "sco_ccr_build_create",
    {
      title: "Create a CCR image build",
      description:
        "Trigger a remote image build from a local Dockerfile (`sco ccr builds create`). Requires confirm: true. The context may be a local directory or an https tarball.",
      inputSchema: {
        ...namespaceShape,
        dockerfile: z.string().min(1).describe("Path to the Dockerfile (-f)"),
        tag: z.string().min(1).describe("Resulting image reference, name:tag (-t)"),
        context: z
          .string()
          .min(1)
          .optional()
          .describe("Build context: local path or https tarball URL (-c)"),
        ...mutationShape,
      },
    },
    async (args) => {
      try {
        const argv = buildCommand(["ccr", "builds", "create"], {
          flags: {
            ...globals,
            "-n": args.namespace,
            "-f": args.dockerfile,
            "-t": args.tag,
            "-c": args.context,
          },
        });
        return await runScoTool(context, {
          argv,
          destructive: true,
          confirm: args.confirm,
          dryRun: args.dryRun,
        });
      } catch (error) {
        return failureResult(toScoError(error));
      }
    },
  );

  server.registerTool(
    "sco_ccr_build_list",
    {
      title: "List CCR builds",
      description: "List image builds in a namespace (`sco ccr builds list`).",
      inputSchema: { ...namespaceShape },
    },
    async (args) => {
      try {
        return await runScoTool(context, {
          argv: buildCommand(["ccr", "builds", "list"], {
            flags: { ...globals, "-n": args.namespace },
          }),
        });
      } catch (error) {
        return failureResult(toScoError(error));
      }
    },
  );

  server.registerTool(
    "sco_ccr_build_get",
    {
      title: "Get a CCR build",
      description: "Fetch build details (`sco ccr builds get`).",
      inputSchema: { ...buildIdShape },
    },
    async (args) => {
      try {
        return await runScoTool(context, {
          argv: buildCommand(["ccr", "builds", "get"], {
            flags: { ...globals, "-n": args.namespace },
            positional: [args.buildId],
          }),
        });
      } catch (error) {
        return failureResult(toScoError(error));
      }
    },
  );

  server.registerTool(
    "sco_ccr_build_log",
    {
      title: "Read a CCR build log",
      description:
        "Fetch the log of an image build (`sco ccr builds log`). Logs are returned as-is, not parsed.",
      inputSchema: { ...buildIdShape },
    },
    async (args) => {
      try {
        return await runScoTool(context, {
          argv: buildCommand(["ccr", "builds", "log"], {
            flags: { ...globals, "-n": args.namespace },
            positional: [args.buildId],
          }),
          parseJson: false,
        });
      } catch (error) {
        return failureResult(toScoError(error));
      }
    },
  );

  server.registerTool(
    "sco_ccr_label_list",
    {
      title: "List CCR image labels",
      description: "List image labels for the account (`sco ccr labels list`).",
      inputSchema: {},
    },
    async () => {
      try {
        return await runScoTool(context, {
          argv: buildCommand(["ccr", "labels", "list"], { flags: globals }),
        });
      } catch (error) {
        return failureResult(toScoError(error));
      }
    },
  );

  server.registerTool(
    "sco_ccr_label_get",
    {
      title: "Get CCR image labels",
      description: "Fetch the labels of one image (`sco ccr labels get`).",
      inputSchema: {
        ...namespaceShape,
        imageName: z.string().min(1).describe("Image name"),
      },
    },
    async (args) => {
      try {
        return await runScoTool(context, {
          argv: buildCommand(["ccr", "labels", "get"], {
            flags: { ...globals, "-n": args.namespace },
            positional: [args.imageName],
          }),
        });
      } catch (error) {
        return failureResult(toScoError(error));
      }
    },
  );

  server.registerTool(
    "sco_ccr_label_update",
    {
      title: "Update CCR image labels",
      description:
        "Set label dimensions on an image (`sco ccr labels update`). Only the dimensions present in tags are sent. Requires confirm: true.",
      inputSchema: {
        ...namespaceShape,
        imageName: z.string().min(1).describe("Image name"),
        tags: labelTagsShape,
        ...mutationShape,
      },
    },
    async (args) => {
      try {
        const dimensions = (Object.keys(LABEL_DIMENSIONS) as LabelDimension[]).filter(
          (key) => (args.tags[key]?.length ?? 0) > 0,
        );
        if (dimensions.length === 0) {
          throw new ScoError(
            "SCO_INVALID_ARGS",
            `provide at least one label dimension: ${Object.keys(LABEL_DIMENSIONS).join(", ")}`,
          );
        }

        const tagFlags: Record<string, string[] | undefined> = {};
        for (const key of dimensions) {
          tagFlags[LABEL_DIMENSIONS[key]] = args.tags[key];
        }

        const argv = buildCommand(["ccr", "labels", "update"], {
          flags: { ...globals, "-n": args.namespace, ...tagFlags },
          positional: [args.imageName],
        });
        return await runScoTool(context, {
          argv,
          destructive: true,
          confirm: args.confirm,
          dryRun: args.dryRun,
        });
      } catch (error) {
        return failureResult(toScoError(error));
      }
    },
  );
}
