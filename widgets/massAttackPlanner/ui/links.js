// Mass Attack Planner UI: origin and target village links.

function createMassAttackPlannerOriginLink(originId, originCoords, targetCoords, requestState) {
    const link = document.createElement('a');
    link.textContent = originCoords;
    link.href = getMassAttackPlannerPlaceUrl(originId);
    link.target = '_blank';
    link.rel = 'noopener noreferrer';

    const normalizedTarget = normalizeMassAttackPlannerCoords(targetCoords);
    const [targetX, targetY] = normalizedTarget.split('|');
    let targetVillage = null;
    if (normalizedTarget && typeof getCachedVillageByCoords === 'function') {
        try {
            targetVillage = getCachedVillageByCoords(targetX, targetY);
        } catch (error) {
            targetVillage = null;
        }
    }
    if (targetVillage?.id) {
        link.href = getMassAttackPlannerPlaceUrl(originId, targetVillage.id);
    } else if (normalizedTarget && typeof TribalWars !== 'undefined' && typeof TribalWars.get === 'function') {
        link.addEventListener('click', function (event) {
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

            const openedTab = window.open('about:blank', '_blank');
            if (!openedTab) return;
            event.preventDefault();
            openedTab.opener = null;

            let navigationHandled = false;
            const requestId = ++requestState.value;
            const navigate = function (destinationId) {
                if (navigationHandled) return;
                navigationHandled = true;
                window.clearTimeout(fallbackTimer);
                openedTab.location.replace(getMassAttackPlannerPlaceUrl(originId, destinationId));
            };
            const fallbackTimer = window.setTimeout(function () { navigate(null); }, 10000);
            try {
                TribalWars.get('api', {
                    ajax: 'target_selection',
                    input: normalizedTarget,
                    type: 'coord',
                    request_id: requestId,
                    limit: 5,
                    offset: 0
                }, function (response) {
                    const villages = response?.villages || response?.response?.villages || [];
                    const match = villages.find(function (village) {
                        return normalizeMassAttackPlannerCoords(`${village.x}|${village.y}`) === normalizedTarget;
                    });
                    navigate(match?.id || null);
                });
            } catch (error) {
                navigate(null);
            }
        });
    }
    return link;
}

function createMassAttackPlannerTargetLink(targetCoords, originId) {
    const link = document.createElement('a');
    const normalizedTarget = normalizeMassAttackPlannerCoords(targetCoords);
    const [targetX, targetY] = normalizedTarget.split('|');
    let targetVillage = null;
    if (normalizedTarget && typeof getCachedVillageByCoords === 'function') {
        try {
            targetVillage = getCachedVillageByCoords(targetX, targetY);
        } catch (error) {
            targetVillage = null;
        }
    }
    link.textContent = targetVillage?.name
        ? `${targetVillage.name} (${normalizedTarget})`
        : normalizedTarget;
    if (targetVillage?.id) {
        const contextVillageId = originId || game_data?.village?.id;
        const linkBase = typeof getVillageLinkBase === 'function' && contextVillageId
            ? getVillageLinkBase(contextVillageId)
            : game_data.link_base_pure;
        link.href = linkBase + 'info_village&id=' + encodeURIComponent(targetVillage.id);
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
    } else {
        link.removeAttribute('href');
        link.className = 'mass-attack-planner-unresolved-target';
        link.setAttribute('data-title', normalizedTarget);
        link.addEventListener('mouseenter', function () { toggleTooltip(link, true); });
        link.addEventListener('mouseleave', function () { toggleTooltip(link, false); });
    }
    return link;
}
