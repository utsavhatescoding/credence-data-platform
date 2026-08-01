# Header and link-preview update

## Why the header looked blocked

The dark banner in the screenshot is a Netlify **private-project access banner**. It is outside the Credence application and overlays the top navigation. It cannot be removed reliably with application CSS.

To remove it and enable public link previews:

1. Open the site in Netlify.
2. Click **Go live or manage access** in the banner.
3. Change site access from private/project members to **Public**.

Credence data remains protected because Supabase authentication, organisation membership, dataset licences, and PostgreSQL Row Level Security control the application data.

## Link preview included

The update adds:

- Open Graph title and description
- 1200 × 630 social preview image
- LinkedIn/Facebook/WhatsApp-compatible image metadata
- Twitter/X large-image metadata
- Canonical URL
- Apple touch icon and PNG favicon

After deployment, social platforms may keep the old preview in cache for a while. Share the URL again after the new deployment is published.
