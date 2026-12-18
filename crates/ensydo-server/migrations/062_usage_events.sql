-- Anonymous usage statistics (pYYOGHqD): devices whose person said yes send which of a few named
-- features they used on a day, under a random ID of that device (never an account, never content;
-- the server reads no session for them, routes/usage.ts). Kept 30 days (usage.ts sweeps the rest),
-- as the privacy policy says. Counting distinct devices per event and day is all they're for.
create table usage_events (
  day date not null,
  device uuid not null,
  event text not null,
  platform text not null,
  primary key (day, device, event)
);
