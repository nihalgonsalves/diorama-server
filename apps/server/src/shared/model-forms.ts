import { authorLabel } from "@diorama-server/core/auth/display-names";
import { jsonCodec } from "@diorama-server/core/json-codec";
import { anchorSchema } from "@diorama-server/protocol/anchors";
import type { z } from "zod";

import { changedDioramaSchema, versionListSchema } from "./api.ts";
import {
  commentIdSchema,
  type CommentList,
  commentListSchema,
  type ModelCommentList,
  modelCommentListSchema,
  type Reply,
} from "./comments.ts";
import { moveDestinationsSchema } from "./moving.ts";
import {
  authored,
  type Authorship,
  authorshipSchema,
  renderForModel,
  withoutFence,
} from "./untrusted.ts";

const anchorJson = jsonCodec(anchorSchema);

export const forModel = (text: string, authorship: Authorship) =>
  renderForModel([authored(text, authorship)]);

const isOwnWords = ({ mine, agent }: Reply) => mine && agent === undefined;

const replyForModel = <Comment extends Reply>(comment: Comment) =>
  isOwnWords(comment) || comment.deleted === true
    ? comment
    : {
        ...comment,
        body: renderForModel([{ text: comment.body, author: comment.author }]),
        ...(comment.agent === undefined ? {} : { agent: authorLabel(comment.agent) }),
      };

const replyForPeople = <Comment extends Reply>(comment: Comment) =>
  isOwnWords(comment) ? comment : { ...comment, body: withoutFence(comment.body) };

export const commentListForModel = (list: CommentList): ModelCommentList => ({
  ...list,
  threads: list.threads.map((thread) => ({
    ...replyForModel(thread),
    anchor:
      thread.anchor === null || thread.anchor_authorship.mine
        ? thread.anchor
        : forModel(anchorJson.encode(thread.anchor), thread.anchor_authorship),
    replies: thread.replies.map(replyForModel),
  })),
});

export const commentListForPeople = (list: ModelCommentList): CommentList => ({
  ...list,
  threads: list.threads.map((thread) => ({
    ...replyForPeople(thread),
    anchor:
      typeof thread.anchor === "string"
        ? anchorJson.parse(withoutFence(thread.anchor))
        : thread.anchor,
    replies: thread.replies.map(replyForPeople),
  })),
});

const modelForm = <People, Model>(
  peopleSchema: z.ZodType<People>,
  modelSchema: z.ZodType<Model>,
  forModelReader: (output: People) => Model,
  forPeople: (output: Model) => People,
) => ({
  peopleSchema,
  modelSchema,
  forModel: (output: unknown) => forModelReader(peopleSchema.parse(output)),
  forPeople: (output: unknown) => forPeople(modelSchema.parse(output)),
});

const sameForm = <Output>(schema: z.ZodType<Output>) =>
  modelForm(
    schema,
    schema,
    (output) => output,
    (output) => output,
  );

const viewOutputForms = [
  sameForm(versionListSchema),
  sameForm(changedDioramaSchema),
  modelForm(commentListSchema, modelCommentListSchema, commentListForModel, commentListForPeople),
  sameForm(commentIdSchema),
  sameForm(authorshipSchema),
  sameForm(moveDestinationsSchema),
];

/** Some clients show the view's tools to the model, so comments are fenced in them and the view undoes it. */
export const viewOutputFormOf = (outputSchema: unknown) => {
  const form = viewOutputForms.find(({ peopleSchema }) => peopleSchema === outputSchema);
  if (!form) throw new Error("A view tool's output needs a form for the model");
  return form;
};
