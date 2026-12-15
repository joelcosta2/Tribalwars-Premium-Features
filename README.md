# Tribalwars: Premium Features

A desktop userscript that adds practical tools for managing TribalWars villages, maps, reports and routine tasks.

Some features reproduce conveniences normally associated with a Premium Account. Others are independent utilities. Automation is optional and may not be allowed on every world.

<table>
	<tr>
		<td><img src=".github/images/overviewExtraInfo2.png" alt="Visual Building Overview Details" style="width: 100%; aspect-ratio: 1 / 1; object-fit: cover;"></td>
		<td><img src=".github/images/map.png" alt="Large Map" style="width: 100%; aspect-ratio: 1 / 1; object-fit: cover;"></td>
	</tr>
	<tr>
		<td><img src=".github/images/overview_villages_production.png" alt="Overview Villages: Production" style="width: 100%; aspect-ratio: 1 / 1; object-fit: cover;"></td>
		<td><img src=".github/images/mapGroups.png" alt="Custom Map Groups" style="width: 100%; aspect-ratio: 1 / 1; object-fit: cover;"></td>
	</tr>
	<tr>
		<td><img src=".github/images/farmAssistant.png" alt="Farm Assistant" style="width: 100%; aspect-ratio: 1 / 1; object-fit: cover;"></td>
		<td><img src=".github/images/mapCtxButtons.png" alt="Map Context Action Buttons" style="width: 100%; aspect-ratio: 1 / 1; object-fit: cover;"></td>
	</tr>
</table>

> **Important:** The script is disabled by default while a Premium Account is active to avoid conflicts with TribalWars' native Premium features. The settings sidebar remains available; enable **Run Script on Premium Account** under General to run the script and access all settings.


## Requirements

- Tampermonkey or another userscript manager that supports `@require`.
- A desktop browser. Mobile pages are ignored.
- A TribalWars address matching `https://*.tribalwars.*/*`.

## Installation

Install the published script from [main.user.js](main.user.js), or use the raw GitHub URL:

`https://github.com/joelcosta2/Tribalwars_Script/raw/master/main.user.js`

After installation, open the script settings in TribalWars and enable the features you need. Most features are disabled or configurable individually.

## Features

### Navigation and Widgets

<details>
<summary>Village Navigation</summary>

> Adds previous and next village controls. The `A` and `D` keys can also be used to switch villages.
> Adds popup village list by groups.

![Village Navigation Arrows](.github/images/navigationArrows.png)

![Village List](.github/images/villageList.png)
![Village List2](.github/images/villageListPopup.png)
</details>

<details>
<summary>Custom Navigation Bar</summary>

> Create shortcuts to frequently used TribalWars pages and arrange them in your preferred order.

![Custom Navigation Bar](.github/images/navigationBar.png)
![Navigation Bar Editor](.github/images/navigationBar_items.png)
</details>

<details>
<summary>Village Notepad</summary>

> Keep a separate note for each village. The editor supports common BBCode tags and resolves players, tribes and coordinates from game data.

![Village Notepad](.github/images/notepad.png)
![Village Notepad2](.github/images/notepad2.png)
</details>

<details>
<summary>Notepad Features</summary>

> Notes can be added not only to your own villages, but to any village's profile page, including villages belonging to other players. All notes, for your own and other villages, can be viewed, edited, exported and imported as JSON from the notepad page.

![Notepad Page](.github/images/extraMemo.png)
</details>

<details>
<summary>Recruitment Widget</summary>

> Recruit troops from the sidebar. Costs, population, resources, training queues and the maximum affordable amount update as you edit the form.

![Recruitment Widget](.github/images/recruitTroops.png)
</details>

<details>
<summary>Building Queue Widget</summary>

> Manage upgrades from the sidebar. The script can keep a local waiting queue and submit upgrades when resources and server slots are available.

![Building Queue](.github/images/extraBuildQueue2.png)
</details>

<details>
<summary>Coin Minting Widget</summary>

> Mint coins from any village with a built Academy, from a sidebar quick-link popup. Shows available resources per village and blocks minting when resources are insufficient. Village loading continues when the popup is closed; reopen it on the same page to see progress or results. The game's loading indicator stays visible during requests, and a notification reports background completion.
> Uses the `coin_multi` POST action to mint the selected coins.
> The sidebar icon shows loading while requests are active, then a check or an error when background work finishes. Opening the widget clears the result.

![Coin Minting: Resources and Quantity Selection](.github/images/coint_mint.png)
</details>

<details>
<summary>Flag Manager Widget</summary>

> Manage the flag of every village from a sidebar popup. The first run reads each village's flag page (flag, icon, lock state and cooldown); later runs only fetch newly acquired villages. Filter by village group, assign a flag from your available inventory, or remove it after confirmation.

![Flag Manager: Village Flags and Actions](.github/images/flag_manager.png)
![Flag Manager: Available Flags](.github/images/flag_manager1.png)
</details>

<details>
<summary>Paladin Manager Widget</summary>

> View every paladin, including those still being recruited, from a sidebar popup: name, level, current village, available skill points and a status icon. Hover over the icon for status details and a live recruitment or training countdown. Click a row or use its name button to expand XP progress and all skills grouped by branch, including unlearned and locked skills. Skills that can be upgraded with the available points and books twinkle; refresh to update their availability. Inventory is fetched on the first opening per page load; the inventory button shows or hides skill books and their quantities, grouped by branch when available. Paladin data comes from a single `screen=statue&mode=overview` request and is cached per world; if the current village has no statue, the home village of a cached paladin is used instead.

![Paladin Manager](.github/images/paladin-manager.png)
</details>

<details>
<summary>Resource Redistribution Widget</summary>

> Configure resource balancing in its own tab, save the settings, then calculate and review transfers before sending them individually or confirming “Send all” in the game's confirmation dialog. Confirmed transfers continue if the widget is closed, and the game's loading indicator remains visible while data is loading or resources are being sent. The group menu in the villages tab filters the displayed villages only; the separate group restriction controls delivery routes. Calculations count incoming resources and reuse the market cache updated by confirmed transfers, without fetching each affected market again. Use Refresh in the header to reload resources and market data for all villages. Uncertain transfers or cache-update failures stop sending and require a manual refresh before recalculating. Saving with automatic coin supply enabled requires confirmation and can start sending resources to selected villages automatically.
> Each origin–destination pair gets one transfer containing all assigned resources. Merchant capacity is rounded up for the combined cargo, not for each individual resource.
> The sidebar icon shows loading during requests and a check or error for background results; opening the widget clears the result.

![Resource Redistribution](.github/images/resource-redistribution.png)
</details>

<details>
<summary>Mass Attack Planner Widget</summary>

> Plan landing times for nobles, nukes and support from the sidebar, including milliseconds in server time. Nukes sent to the same village aim for the same landing time, with no 100 ms gap between them. Noble trains and support keep their ordered spacing. Choose the slowest units using troop icons and expand the calculated BBCode when needed. Set troops for each plan and enable the scheduler to send commands; network and browser timing mean exact arrival times are not guaranteed.

![Mass Attack Planner: Origins, Targets and Launch Times](.github/images/attack_planner.png)

> Import as Acid/Nexus BBCode from Plans to create separate editable plans for each target player and Full/Fake type. Imported times are preserved and checked against the ram travel time; warnings do not correct them. Full attacks use all available axes, light cavalry, rams, catapults and paladin, plus five scouts when at least five are available. Fake attacks use one ram and enough scouts to reach the fake limit, calculated from rally point data when preparing the command. Troops are checked shortly before sending, not at the exact instant of launch. Catapult targets come from the BBCode. Imports do not start automatically: enable each target manually.
</details>

<details>
<summary>Support Planner Widget</summary>

> Paste destination coordinates with optional numbered positions, select an origin group and specify maximum spearmen, swordsmen, heavy cavalry and a reserve percentage. The reserve for each unit is a percentage of that origin's total own troops, including troops away; only troops above that reserve and currently in the village can be sent. An origin below its reserve for one unit can still send other units. Counts come from the recruitment page's `in village/total` values, stored separately from other troop snapshots. If a unit is missing from recruitment, the planner uses the rally point's own troops at home, in transit, supporting other villages and scavenging to calculate its total, excluding received support. Update villages when those counts are missing or at least 30 minutes old; stale counts are warned about and can still be used. Copied tables can include expected troops in spear/sword/heavy order after the percentage; missing troop values in such rows count as zero. They are shown as `position - coordinates / spear / sword / heavy` and each amount is capped by its configured maximum. Coordinates without expected quantities use the configured maximum. Inputs are saved per world and player; calculations and results are not restored. Drag the header to move the popup. The planner prioritizes the nearest origins, using available requested troops to break ties, and fills destinations in order, stopping when a destination cannot be fully supplied. Destinations outside your tribe or with unverifiable ownership are disabled; your own villages remain eligible. The check uses cached village and player map data (normally refreshed hourly), not live ownership; missing or outdated data disables the destination. The cache is checked again before each send. Estimated travel times use the slowest unit in each support command: over 48 hours is orange and over 96 hours is red. Select destinations to send; sending stops on errors or uncertain results. The output lists confirmed troops as `position-or-coordinates/spear/sword/heavy`. Check the rally point before retrying an uncertain send.
> The sidebar icon shows loading while the planner refreshes troops, resolves targets or sends support. Troop updates continue if the popup is closed; reopen it to see progress or results. The popup cannot be closed while calculating or sending support.
</details>

<details>
<summary>Village Groups Widget</summary>

> Shows which Custom groups the current village belongs to, from the sidebar.
</details>

### Overview

<details>
<summary>Visual Building Overview</summary>

> Adds building levels, resource information and queue timers to the overview page. Also supports non visual screen.

![Visual Building Overview Details](.github/images/overviewExtraInfo2.png)
![Visual Building Overview NonVisual](.github/images/overviewNonPremiumExtraInfo.png)
</details>

<details>
<summary>Overview Villages</summary>

> Enhances the all-villages overview with building queues, dedicated Troops and Commands tabs, storage fill times, a trader/market tab, manually assignable village groups, village notes and customizable quick links.

> The **Buildings** tab shows each village's building levels and the same active/local construction queue as Production. Construction and demolition controls are disabled placeholders. Levels are saved whenever the construction queue is parsed. Production and Buildings share main-page refreshes: opening a tab requests only visible villages not yet refreshed in this page session, reuses queued/in-flight requests, and keeps started batches running when switching tabs. Tabs do not start their data requests before being opened.

> Click the village name, points or building headers to sort all villages in the selected group before pagination; clicking the same header again reverses the order. Unknown values stay last in either direction. Sorting uses cached values at the time of the click, keeping pages stable during background refreshes; click again to include updated values.

> The **Research** tab reads and saves each visible village's `BuildingSmith.techs` data from `screen=smith`, showing researched/available/blocked states (or numeric levels on multi-level worlds), sortable headers and a link to the village's smithy. Requests start only when Research is opened, are deduplicated including queued villages, and continue after switching tabs. The flag column reads the existing Flag Manager cache without fetching flag pages and links to that manager; descriptions longer than 22 characters are truncated with `...`, with the full text in the game's hover tooltip. Available research can be started directly, with at most one research in progress per village; clickable indicators show the game's tooltip with a research hint. Active research uses a unit icon and can be cancelled through the delete icon after the game's UI confirmation, using its server order ID. Both actions use the target village and current CSRF token, and the returned smithy fragments update the cache without another GET. Active research shows a live countdown parsed from `#current_research`; completion triggers one refresh per order while its village is visible.

> The Troops tab shows five rows for each visible village: own troops at home, all troops in the village (including received support), troops away (including scavenging and support sent to any player), troops in transit and their total. It fetches data from the rally point troops page and normally uses a 30-minute cache. The **Update troops** setting bypasses that cache on the first automatic refresh per village in each page session; with it off, group changes only filter cached data.

> **Dynamic groups** are rule-based groups that fill themselves from cached village data. Create, edit, duplicate, enable or delete them in the Dynamic groups tab; each group has a name, a match mode (all conditions / any condition) and a list of conditions. Available fields: points, continent (`=` only), population (% used or free), academy, level of any main building, warehouse fill (%, highest/lowest or per resource), available merchants (number or %) and troops per unit (own, at home or total). A live preview shows how many villages match and how many lack data. Example: population above 90%, with academy and no noble. Villages whose data is not cached yet keep their previous membership. The former built-in groups (academy, developed, noble) are migrated as editable groups, and enabled groups also appear in the group menu and navigation.

**Production**

![Overview Villages: Resources, Building and Recruitment Queues](.github/images/overview_villages_production.png)

**Troops**

![Overview Villages: Own Troops, In Village, Away, In Transit and Total](.github/images/overview_villages_troops.png)

**Commands**

![Overview Villages: Attacks, Support and Returning Commands](.github/images/overview_villages_commands.png)

**Market**

![Overview Villages: Resource Transports and Merchants](.github/images/overview_villages_market.png)

**Groups**

![Overview Villages: Manual Group Management and Village Assignments](.github/images/overview_villages_groups.png)
</details>

### Map and Commands

<details>
<summary>Large Map</summary>

> Use a larger map and choose its size from the map controls.

![Large Map](.github/images/map.png)
![Large Map](.github/images/largeMap.png)
![Large Map Commands](.github/images/largeMap2.png)
</details>

<details>
<summary>Saved Map Positions</summary>

> Use the Add position link below Saved Positions to save named coordinates and jump back to them later. Positions are stored per world and player and can be removed from the legend. Long lists wrap within the legend.
</details>

<details>
<summary>Village Hover Information</summary>

> Adds extra village information, including recent attacks, loot, discovered resources and morale, when hovering over a village on the map.

![Village Hover Own Information](.github/images/mapHoverOwn.png)
![Village Hover Information](.github/images/mapVillageHoverExtraInfo.png)
</details>

<details>
<summary>Village Outgoing Commands and Travel Times</summary>

> Displays outgoing command icons from your selected village and calculates travel times for available unit types.

![Outgoing Commands](.github/images/outgoingCommands.png)
</details>

<details>
<summary>Custom Map Groups</summary>

> Create coloured groups matching village coordinates, players or tribes. Groups are stored per world and player, and the first matching group takes priority. Open the editor using the Manage Groups link below the Custom Groups label; long lists wrap within the legend.

> Manage groups in a responsive split view: the group list and priority controls on the left, and the editor on the right (stacked on smaller screens). Select a row to edit, use its checkbox to toggle visibility or its delete icon to remove it. Inactive rows are grey but remain editable. Add New, next to the Manage Groups title, shows a selected temporary row until you save or leave the new-group editor. The editor groups name/color, members and map appearance separately. When matching villages, paste copied tables or other text to extract unique coordinates automatically; player names and tribe tags remain one per line.

> Select **Custom** to filter by barbarian ownership, village points, or a radius. Search Center starts at the current map center whenever the editor opens; Center updates it to the latest map position, and saving fixes that origin for the group. Expand **Villages found (count)** to see up to 50 nearby matches from cached world data; the count shows a loading icon while searching. Click a coordinate to center the map. An active Custom group draws the configured shape as matching villages load. If no shape was selected, it draws a color marker.

> The Map Groups action is also available from the native village context menu wherever a village is listed, including reports, reservation lists and notepad links. A quick-add link next to the TWStats link on player, tribe and village profile pages also lets you toggle groups.

![Custom Map Groups](.github/images/mapGroups.png)
![Custom Map Groups2](.github/images/mapGroups2.png)
</details>

<details>
<summary>Village Reservations</summary>

> Reserve or release villages from the native village context menu. The action is available on the map and wherever the game displays a village context link, using the reservation planner and local reservation cache.
</details>

<details>
<summary>Troop Templates</summary>

> Create, edit, delete and apply custom troop templates in command forms. Select up to two templates to show as quick-attack buttons on the map.

![Troop Templates](.github/images/troopTemplates.png)
</details>

<details>
<summary>Map Context Action Buttons</summary>

> Adds quick action buttons to the map context menu for quick attacks using saved troop templates, quick reservations and quick addition of villages to map groups.

![Map Quick Action Buttons](.github/images/mapCtxButtons.png)
</details>

<details>
<summary>Farm Assistant (Local)</summary>

> A free alternative to the Premium Farm Assistant. Navigate to `screen=am_farm_twp` to see a list of previously attacked villages (built entirely from cached attack reports), with one-click troops sending from the current village.

> Only villages that already have a cached attack report are listed — there is no automatic discovery of new targets, and building-target selection for catapults/rams is not supported.

![Farm Assistant](.github/images/farmAssistant.png)
</details>

### Reports and Simulator

<details>
<summary>Report to Simulator</summary>

> Adds links to open the simulator with all defenders, village defenders, or surviving attacker and defender troops, along with wall level, luck, morale, religion and applicable buffs from an attack report.

![Report to Simulator](.github/images/simulatorButton.png)
</details>

<details>
<summary>TWStats Player History</summary>

> Adds extra player history and ranking information to player profiles using a request to TWStats.

> This feature depends on the external `twstats.com` service and may stop working if its pages or availability change.

> If TWStats blocks an automatic request, click the notification above the history table to update it. Complete any verification in the new tab; the notification shows progress and the result, and the tab closes automatically after a successful update when the browser permits it. The last successful history is cached for one hour.

![TWStats Player History](.github/images/playerProfileStats.png)
</details>

### Automation

<details>
<summary>Auto Daily Bonus</summary>

> Collects the daily bonus when it is available and schedules the next check using server time.
</details>

<details>
<summary>Auto Build Instant Free</summary>

> Completes an eligible active building upgrade during TribalWars' final three-minute free window.
</details>

### Interface and Settings

<details>
<summary>Settings</summary>

> Enable or disable features, arrange widgets, configure automation and export or import all script settings as JSON.

![Script Settings](.github/images/scriptSettings.png)
</details>

<details>
<summary>Languages</summary>

> The interface is available in English and Portuguese.
</details>

<details>
<summary>Small Interface Improvements</summary>

> Optional utilities include hiding Premium promotions, redirecting training buildings to recruitment pages and keeping the page active while it is open.

![Premium Promotion Removal](.github/images/premium_promo.png)
</details>

<details>
<summary>Bot Protection Handling</summary>

> When TribalWars displays an anti-bot screen, the script stops further feature activity to avoid issuing new requests. Requests already in progress are not necessarily cancelled. This behavior is controlled in the settings.
</details>

## Recommended Settings

- **Use 100 entries per page wherever available.** Set listing pages to their maximum of 100 entries to reduce the number of paginated requests needed to update data. For example, check the page-size controls on tribe reservations (`/game.php?screen=ally&mode=reservations`) and reports (`/game.php?screen=report`). These are example paths on your current world's domain; change the page size using the game's controls.
- **Use village groups in the all-villages overview** (`/game.php?screen=overview_villages`). Select smaller groups instead of all villages when refreshing information to reduce bursts of per-village requests.

## Data and Limitations

- IndexedDB stores structured data for build queues, recruitment data, reports, notes and map data.
- `localStorage` stores settings and selected world- or player-specific data.
- The extra building queue is a local waiting queue. It does not increase the server's real queue limit: normally two slots for free accounts and five for Premium accounts.
- The browser tab must remain open for the local build queue and scheduled automation to run. (It's not recommended to leave the tab open on *overview_villages* page.)
- Mobile pages are not supported.
- Some overview and troop data is cached and may require a refresh.
- Map and report information depends on the data available from TribalWars pages.
- The script includes server-timezone handling and is expected to work across different countries and worlds. Some features scrape HTML text, so language or markup changes may cause problems. Please report them so they can be investigated.
- Some anti-bot cache/offline settings are not implemented.
- The dark-mode module exists in the codebase but is not currently exposed as an active setting.
- The Farm Assistant (`screen=am_farm_twp`) relies on TribalWars serving an empty page for an unrecognised screen name; it caches reports info to be used by the farm assistant.

## Local Development

[main.user.js](main.user.js) is the distributable entry point and loads the published files from GitHub.

[main_local.user.js](main_local.user.js) is the local-development entry point. Its `@require` paths must point to local files using the `file:///...` format. In Tampermonkey, enable **Allow access to file URLs** for the browser extension.

Edit the feature files directly, then reload the TribalWars page to test them. Reinstall the local userscript only when changing its metadata or local `@require` paths.

Run `node i18n/validate.js` after changing translations. It checks JSON validity, locale parity, non-empty values and literal `t()` calls across the project.

## Credits

The local Map SDK adaptation is based on the Map SDK by Thomas "Sass" Ameye: https://shinko-to-kuma.com/scripts/mapSdk.js. Thank you to the author for providing the original foundation.

## License and Disclaimer

This project is licensed under the [Personal Use License](LICENSE).

The code may be used, copied and modified for personal, non-commercial purposes only. Selling the project, selling modified versions, sublicensing it or including it in a commercial product or service is not permitted without prior written permission from the author.

This project is not affiliated with, endorsed by or sponsored by InnoGames or TribalWars. TribalWars and InnoGames are trademarks of their respective owners.

This project is provided for personal use and experimentation. Automation may violate the Terms of Service or local rules of a TribalWars world.

The software is provided "as is", without guarantees of availability, accuracy or compatibility. It may not work on every world, country, language or game version. Some features interact with external services or parse TribalWars HTML, which may change without notice.

> **A note from an entirely unnamed experimental subject:** “Tested with 100 villages so far. Still not banned.”

Use automations only if you accept the risks. The author is not responsible for bans, restrictions or data loss.
