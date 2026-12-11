# Settings are grouped cards

Every Settings section is built from grouped cards (`components/app/settings/`): a group is a
rounded card with rows split by hairlines, its name small above it and a note below, every row
at least 52 px with the label on the left and the control on the right. Selects in a row are the
quiet value with a › (`SettingsSelect`), statuses (blocked, a warning) a coloured banner
(`SettingsBanner`), lone actions (Export, Import) plain buttons under the section's
description. On desktop Settings is a large dialog with the title in the sidebar and the section
centred under its title and description. New settings use these components rather than loose
rows.

**Why:** the same cards in the list of sections and in every section make them one design on
both screens and line up controls that would otherwise sit loose at different heights.
