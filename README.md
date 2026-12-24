# Abls-Habitat Project

Abls-Habitat is my own project to do home automation. it presents:

* one or more [Agents](https://github.com/sebaru/abls-habitat-agent), in house, to interact with sensors and outputs
* one [API](https://github.com/sebaru/abls-habitat-api) on SaaS, main process of project, to handle all of agents
* one [Console](https://github.com/sebaru/abls-habitat-console) to configure each element and develop [D.L.S module](https://docs.abls-habitat.fr/)
* one [Home](https://github/com/sebaru/abls-habitat-home) frontend for all users

This software is Work In Progress. It is a complete refund of all-in-one Watchdog Project.
I'm developing on my sparse-time, not so easy with little kid :-).

All detailed documentations [are here](https://docs.abls-habitat.fr)
Have a good day, Sebaru.

## What is Abls-Habitat Console ?

**Console** is the priviledged user part of project.
It permits to manage domains and user access, to handle synoptics, DLS modules, and set every connectors configuration and mappings.

The API status page displays the Whisper speech recognition and Ollama server URLs returned by `/status`.

## DLS execution status

The module list shows **Exécution** immediately after **Enabled**, separately
from **Compilation**. It displays the API's `running_status`: `never started`,
`Running`, `not running` (disabled), `stopped` (clean unload/shutdown), or an
escaped load-error diagnostic.
The initial values come from `/dls/list`; `browsers/DLS/STATUS` updates the
matching row live without resetting pagination or sorting. MQTT.js handles
reconnection and resubscription without triggering a REST refresh. The next
refresh retrieves persisted states missed while disconnected.
The value is the last state reported by the agent, not an online indicator.

## Synoptic assistant

From the synoptic list, the assistant can propose creating an empty synoptic,
without any DLS module. Its creation button opens the existing form with the
parent, label and page prefilled. Review the settings and submit the form to
create the synoptic; the proposal itself does not write anything.

## Action buttons

Page action bars use standard Bootstrap buttons with `text-nowrap flex-shrink-0`.
Their grid column uses `col-12 col-md-auto ms-md-auto d-flex flex-wrap gap-2 justify-content-end align-items-start`
so whole buttons wrap onto a new line instead of splitting their labels. Do not set fixed button heights.

Keep `btn-sm` for table actions and compact card actions. Card action containers use flex wrapping and `gap-2`.
Reserve joined button groups for related commands; do not add `flex-wrap` to a joined `btn-group`.
Mixed controls must fit their container (`mw-100` for bounded widths), and modal footers keep Bootstrap's layout.

Check action heights, wrapping, dropdowns and disabled/loading states on narrow and wide screens when changing these controls.

The user menu in the top navigation shows the user's initials; hovering or focusing it reveals their full name.
Keep the dropdown button and menu as siblings inside the tooltip container so Bootstrap's
delegated click and keyboard handlers can find the menu. No custom click handler is needed.

## Installation with apache Httpd

Make sure apache, php and composer packages are installed. Then follow these command lines:

    # dnf install -y httpd mod_ssl php-fpm php
    # mkdir /var/www/html/abls-console
    # cd /var/www/html/abls-console
    # git clone https://github.com/sebaru/abls-habitat-console.git .
    # mkdir writable
    # mkdir writable/cache
    # mkdir writable/debugbar
    # mkdir writable/logs
    # mkdir writable/session
    # mkdir writable/uploads
    # chmod a=rwx -R writable
    # composer update

Create Let's Encrypt certificate for your domain and adapt domain and certificate names in httpd-abls-console.conf.sample. And finally do:

    # cp httpd-abls-console.conf.sample /etc/httpd/conf.d/httpd-abls-console.conf
    # systemctl restart httpd

## Upgrade

When upgrading, follow these command lines:

    # cd /var/www/html/abls-console
    # git pull
    # cp vendor/codeigniter4/framework/public/index.php public/index.php
    # cp vendor/codeigniter4/framework/spark .

## Setup

Edit /var/www/html/abls-console/.env and change as you want:

    CI_ENVIRONMENT = production
    ABLS_API       = 'https://api.abls-habitat.fr'
    IDP_REALM      = "Abls-Habitat"
    IDP_URL        = "https://idp.abls-habitat.fr"
    IDP_CLIENT_ID  = "abls-habitat-console"
    app.baseURL    = 'https://console.abls-habitat.fr'
