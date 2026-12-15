// Mass Attack Planner UI: reusable form controls.

function createMassAttackPlannerField(labelText, control) {
    const field = document.createElement('div');
    field.className = 'mass-attack-planner-field';
    const caption = document.createElement('span');
    caption.textContent = labelText;
    if (control.classList.contains('mass-attack-planner-unit-select')) {
        control.dataset.label = labelText;
        updateMassAttackPlannerUnitSelect(control);
    } else {
        control.setAttribute('aria-label', labelText);
    }
    field.append(caption, control);
    return field;
}

function createMassAttackPlannerSelect(options, selected, speeds) {
    const dropdown = document.createElement('details');
    dropdown.className = 'mass-attack-planner-unit-select';
    const summary = document.createElement('summary');
    const image = document.createElement('img');
    image.alt = '';
    const label = document.createElement('span');
    summary.append(image, label);
    const select = document.createElement('select');
    select.hidden = true;
    const choices = document.createElement('div');
    choices.className = 'mass-attack-planner-unit-choices';
    options.forEach(function (option) {
        const element = document.createElement('option');
        element.value = option.unit;
        element.textContent = t(option.labelKey);
        element.disabled = !(speeds[option.unit] > 0);
        select.appendChild(element);
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.unit = option.unit;
        button.disabled = element.disabled;
        const icon = document.createElement('img');
        icon.src = `/graphic/unit/unit_${option.unit}.webp`;
        icon.alt = '';
        button.append(icon, document.createTextNode(element.textContent));
        choices.appendChild(button);
    });
    const preferred = options.find(option => option.unit === selected && !select.querySelector(`option[value="${option.unit}"]`)?.disabled);
    select.value = preferred ? preferred.unit : (Array.from(select.options).find(option => !option.disabled)?.value || '');
    dropdown.append(summary, select, choices);
    return dropdown;
}

function updateMassAttackPlannerUnitSelect(dropdown) {
    const select = dropdown.querySelector('select');
    const selected = select.selectedOptions[0];
    const summary = dropdown.querySelector('summary');
    const image = summary.querySelector('img');
    image.hidden = !selected;
    if (selected) image.src = `/graphic/unit/unit_${selected.value}.webp`;
    summary.querySelector('span').textContent = selected?.textContent || '';
    summary.setAttribute('aria-label', `${dropdown.dataset.label}: ${selected?.textContent || ''}`);
    dropdown.querySelectorAll('button[data-unit]').forEach(button => {
        button.setAttribute('aria-pressed', String(button.dataset.unit === select.value));
    });
}
