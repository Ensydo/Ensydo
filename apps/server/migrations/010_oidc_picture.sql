-- The picture URL from the OIDC provider's last login (plain: the provider's, not the user's
-- content), so the server can fetch it again when the client asks whether it changed. Additive.
alter table users add column oidc_picture text;
