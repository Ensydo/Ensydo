import {
  AgentFieldsSchema,
  AgentPayloadSchema,
  PAYLOAD_SCHEMA,
  AttachmentEntrySchema,
  CalendarFieldsSchema,
  CalendarSourceSchema,
  CalendarPayloadSchema,
  ChecklistEntrySchema,
  CommentFieldsSchema,
  CommentPayloadSchema,
  ContactFieldsSchema,
  ContactPayloadSchema,
  DeviceFieldsSchema,
  DevicePayloadSchema,
  DueSchema,
  ExpectedFieldsSchema,
  ExpectedPayloadSchema,
  InviteTimesFieldsSchema,
  InviteTimesPayloadSchema,
  FIELD_DEFAULTS,
  FILTER_DATES,
  FilterFieldsSchema,
  FilterRulesSchema,
  FilterPayloadSchema,
  FollowFieldsSchema,
  FollowPayloadSchema,
  HabitAmountSchema,
  HabitCategoryFieldsSchema,
  HabitCategoryPayloadSchema,
  HabitCheckinSchema,
  HabitFieldsSchema,
  HabitGoalSchema,
  MAX_REMINDERS,
  HabitJoinSchema,
  HabitOftenSchema,
  HabitWhoSchema,
  HabitLogFieldsSchema,
  HabitLogPayloadSchema,
  HabitPayloadSchema,
  HabitPrefsFieldsSchema,
  MAX_HABIT_REMINDERS,
  HabitPrefsPayloadSchema,
  InvitedFieldsSchema,
  InvitedPayloadSchema,
  ItemFieldsSchema,
  RepeatSchema,
  RepeatEndSchema,
  MAX_TAG_LENGTH,
  MAX_TAGS,
  MAX_FORMER_IDS,
  ItemPayloadSchema,
  KeyPayloadSchema,
  ListFieldsSchema,
  ListViewSchema,
  ListPayloadSchema,
  LogEntrySchema,
  LogPayloadSchema,
  LookedPayloadSchema,
  SeenFieldsSchema,
  MAX_AVATAR_LENGTH,
  MAX_TEMPLATE_TASKS,
  MemberFieldsSchema,
  MemberPayloadSchema,
  NOTIFY_LEVELS,
  NotifyFieldsSchema,
  NotifyPayloadSchema,
  VIEW_TYPES,
  ListLayoutFieldsSchema,
  ListLayoutPayloadSchema,
  OwnerFieldsSchema,
  OwnerPayloadSchema,
  PayloadSchema,
  SectionPayloadSchema,
  SectionFieldsSchema,
  SettingsPayloadSchema,
  SettingsFieldsSchema,
  SwipeActionSchema,
  PlacementPayloadSchema,
  PlacementFieldsSchema,
  ViewLinkPayloadSchema,
  ViewLinkFieldsSchema,
  ReadPayloadSchema,
  ReadFieldsSchema,
  SeenPayloadSchema,
  ReminderSeenPayloadSchema,
  ReminderSeenFieldsSchema,
  ProfilePayloadSchema,
  ProfileFieldsSchema,
  TemplatePayloadSchema,
  TemplateFieldsSchema,
  TemplateContentSchema,
  UnsupportedSchemaError,
} from '../data/schema';
export {
  AgentFieldsSchema,
  AgentPayloadSchema,
  PAYLOAD_SCHEMA,
  AttachmentEntrySchema,
  CalendarFieldsSchema,
  CalendarSourceSchema,
  CalendarPayloadSchema,
  ChecklistEntrySchema,
  CommentFieldsSchema,
  CommentPayloadSchema,
  ContactFieldsSchema,
  ContactPayloadSchema,
  DeviceFieldsSchema,
  DevicePayloadSchema,
  DueSchema,
  ExpectedFieldsSchema,
  ExpectedPayloadSchema,
  FIELD_DEFAULTS,
  FILTER_DATES,
  FilterFieldsSchema,
  FilterRulesSchema,
  FilterPayloadSchema,
  FollowFieldsSchema,
  FollowPayloadSchema,
  HabitAmountSchema,
  HabitCategoryFieldsSchema,
  HabitCategoryPayloadSchema,
  HabitCheckinSchema,
  HabitFieldsSchema,
  HabitGoalSchema,
  MAX_REMINDERS,
  HabitJoinSchema,
  HabitOftenSchema,
  HabitWhoSchema,
  HabitLogFieldsSchema,
  HabitLogPayloadSchema,
  HabitPayloadSchema,
  HabitPrefsFieldsSchema,
  MAX_HABIT_REMINDERS,
  HabitPrefsPayloadSchema,
  InvitedFieldsSchema,
  InvitedPayloadSchema,
  ItemFieldsSchema,
  RepeatSchema,
  RepeatEndSchema,
  MAX_TAG_LENGTH,
  MAX_TAGS,
  MAX_FORMER_IDS,
  ItemPayloadSchema,
  KeyPayloadSchema,
  ListFieldsSchema,
  ListViewSchema,
  ListPayloadSchema,
  LogEntrySchema,
  LogPayloadSchema,
  LookedPayloadSchema,
  SeenFieldsSchema,
  MAX_AVATAR_LENGTH,
  MAX_TEMPLATE_TASKS,
  MemberFieldsSchema,
  MemberPayloadSchema,
  NOTIFY_LEVELS,
  NotifyFieldsSchema,
  NotifyPayloadSchema,
  VIEW_TYPES,
  ListLayoutFieldsSchema,
  ListLayoutPayloadSchema,
  OwnerFieldsSchema,
  OwnerPayloadSchema,
  PayloadSchema,
  SectionPayloadSchema,
  SectionFieldsSchema,
  SettingsPayloadSchema,
  SettingsFieldsSchema,
  SwipeActionSchema,
  PlacementPayloadSchema,
  PlacementFieldsSchema,
  ViewLinkPayloadSchema,
  ViewLinkFieldsSchema,
  ReadPayloadSchema,
  ReadFieldsSchema,
  SeenPayloadSchema,
  ReminderSeenPayloadSchema,
  ReminderSeenFieldsSchema,
  ProfilePayloadSchema,
  ProfileFieldsSchema,
  TemplatePayloadSchema,
  TemplateFieldsSchema,
  TemplateContentSchema,
  UnsupportedSchemaError,
};
import * as v from 'valibot';
/**
 * What a change or comment came through, on history entries and comments: 'mcp' is an AI app
 * through `ensydo mcp` (docs/decisions). Unset: the person's own hand (app, CLI). Unknown values
 * (newer clients) are kept and shown as nothing.
 */
export type Via = 'mcp';
export type Due = v.InferOutput<typeof DueSchema>;
export type Repeat = v.InferOutput<typeof RepeatSchema>;
export type RepeatEnd = v.InferOutput<typeof RepeatEndSchema>;
/** A repeat with its end, as the apps handle it; stored as the two fields `repeat` and `repeatEnd`. */
export type RepeatRule = Repeat & RepeatEnd;
export type SwipeAction = v.InferOutput<typeof SwipeActionSchema>;
export type NotifyLevel = (typeof NOTIFY_LEVELS)[number];
/** A list's view type, as its `listLayout` record says it (6zRmgfRH) */
export type ViewType = (typeof VIEW_TYPES)[number];
export type HabitGoal = v.InferOutput<typeof HabitGoalSchema>;
export type HabitOftenFields = v.InferOutput<typeof HabitOftenSchema>;
export type HabitAmount = v.InferOutput<typeof HabitAmountSchema>;
export type HabitWhoFields = v.InferOutput<typeof HabitWhoSchema>;
export type CalendarSource = v.InferOutput<typeof CalendarSourceSchema>;
export type FilterDate = (typeof FILTER_DATES)[number];
export type FilterRules = v.InferOutput<typeof FilterRulesSchema>;
export type TemplateContent = v.InferOutput<typeof TemplateContentSchema>;
export type KeyPayload = v.InferOutput<typeof KeyPayloadSchema>;
export type LogPayload = v.InferOutput<typeof LogPayloadSchema>;
export type LogEntry = v.InferOutput<typeof LogEntrySchema>;
export type ListPayload = v.InferOutput<typeof ListPayloadSchema>;
export type ListView = v.InferOutput<typeof ListViewSchema>;
/** An item as the code sees it: without `due`, the start date's old name (see the schema). */
export type ItemPayload = Omit<v.InferOutput<typeof ItemPayloadSchema>, 'fields'> & {
  fields: ItemFields;
};
export type SectionPayload = v.InferOutput<typeof SectionPayloadSchema>;
export type ChecklistEntry = v.InferOutput<typeof ChecklistEntrySchema>;
export type AttachmentEntry = v.InferOutput<typeof AttachmentEntrySchema>;
export type SettingsPayload = v.InferOutput<typeof SettingsPayloadSchema>;
export type ContactPayload = v.InferOutput<typeof ContactPayloadSchema>;
export type PlacementPayload = v.InferOutput<typeof PlacementPayloadSchema>;
export type OwnerPayload = v.InferOutput<typeof OwnerPayloadSchema>;
export type InvitedPayload = v.InferOutput<typeof InvitedPayloadSchema>;
export type ExpectedPayload = v.InferOutput<typeof ExpectedPayloadSchema>;
export type InviteTimesPayload = v.InferOutput<typeof InviteTimesPayloadSchema>;
export type ViewLinkPayload = v.InferOutput<typeof ViewLinkPayloadSchema>;
export type ViewLinkFields = ViewLinkPayload['fields'];
export type MemberPayload = v.InferOutput<typeof MemberPayloadSchema>;
export type AgentPayload = v.InferOutput<typeof AgentPayloadSchema>;
export type CommentPayload = v.InferOutput<typeof CommentPayloadSchema>;
export type ReadPayload = v.InferOutput<typeof ReadPayloadSchema>;
export type FollowPayload = v.InferOutput<typeof FollowPayloadSchema>;
export type NotifyPayload = v.InferOutput<typeof NotifyPayloadSchema>;
export type ListLayoutPayload = v.InferOutput<typeof ListLayoutPayloadSchema>;
export type SeenPayload = v.InferOutput<typeof SeenPayloadSchema>;
export type LookedPayload = v.InferOutput<typeof LookedPayloadSchema>;
export type ReminderSeenPayload = v.InferOutput<typeof ReminderSeenPayloadSchema>;
export type DevicePayload = v.InferOutput<typeof DevicePayloadSchema>;
export type ProfilePayload = v.InferOutput<typeof ProfilePayloadSchema>;
export type ProfileFields = ProfilePayload['fields'];
export type HabitPayload = v.InferOutput<typeof HabitPayloadSchema>;
export type HabitFields = HabitPayload['fields'];
export type HabitCheckin = v.InferOutput<typeof HabitCheckinSchema>;
export type HabitLogPayload = v.InferOutput<typeof HabitLogPayloadSchema>;
export type HabitLogFields = HabitLogPayload['fields'];
export type HabitPrefsPayload = v.InferOutput<typeof HabitPrefsPayloadSchema>;
export type HabitPrefsFields = HabitPrefsPayload['fields'];
export type HabitMode = NonNullable<HabitFields['mode']>;
export type HabitCategoryPayload = v.InferOutput<typeof HabitCategoryPayloadSchema>;
export type HabitCategoryFields = HabitCategoryPayload['fields'];
export type CalendarPayload = v.InferOutput<typeof CalendarPayloadSchema>;
export type CalendarFields = CalendarPayload['fields'];
export type FilterPayload = v.InferOutput<typeof FilterPayloadSchema>;
export type FilterFields = FilterPayload['fields'];
export type TemplatePayload = v.InferOutput<typeof TemplatePayloadSchema>;
export type TemplateFields = TemplatePayload['fields'];
export type Payload =
  | Exclude<
      v.InferOutput<typeof PayloadSchema>,
      {
        type: 'item';
      }
    >
  | ItemPayload;
export declare function isPersonalOnly(type: Payload['type']): boolean;
/** Payloads made of fields with HLC timestamps, merged field by field. */
export type FieldPayload =
  | ListPayload
  | ItemPayload
  | SectionPayload
  | SettingsPayload
  | ContactPayload
  | PlacementPayload
  | OwnerPayload
  | InvitedPayload
  | ExpectedPayload
  | InviteTimesPayload
  | ViewLinkPayload
  | MemberPayload
  | AgentPayload
  | CommentPayload
  | ReadPayload
  | FollowPayload
  | NotifyPayload
  | ListLayoutPayload
  | SeenPayload
  | LookedPayload
  | ReminderSeenPayload
  | DevicePayload
  | ProfilePayload
  | HabitPayload
  | HabitLogPayload
  | HabitPrefsPayload
  | HabitCategoryPayload
  | CalendarPayload
  | FilterPayload
  | TemplatePayload;
export type ListFields = ListPayload['fields'];
export type ItemFields = Omit<v.InferOutput<typeof ItemFieldsSchema>, 'due'>;
export type SectionFields = SectionPayload['fields'];
export type SettingsFields = SettingsPayload['fields'];
export type CommentFields = CommentPayload['fields'];
/** Timestamps and values of a record or an entry (see STAMPS). */
export interface Stamped<F extends object = Record<string, unknown>> {
  t: string;
  ts?: Record<string, string>;
  fields: F;
}
/**
 * Validates a decrypted payload. Throws UnsupportedSchemaError for payloads of another schema
 * version (written by a newer client), so callers can keep them as they are; throws a ValiError
 * for anything else invalid (openRecords keeps those pending too).
 */
export declare function parsePayload(raw: unknown): Payload;
