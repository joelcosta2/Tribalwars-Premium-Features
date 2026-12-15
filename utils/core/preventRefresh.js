// Prevents accidental page exit while registered activities are in progress.
(function () {
    'use strict';

    const activeActivities = new Set();

    function handleBeforeUnload(event) {
        if (!activeActivities.size) return;
        event.preventDefault();
        event.returnValue = '';
    }

    window.PreventRefresh = {
        begin() {
            const activity = Symbol('preventRefresh');
            activeActivities.add(activity);
            if (activeActivities.size === 1) window.addEventListener('beforeunload', handleBeforeUnload);

            let finished = false;
            return function finish() {
                if (finished) return;
                finished = true;
                activeActivities.delete(activity);
                if (!activeActivities.size) window.removeEventListener('beforeunload', handleBeforeUnload);
            };
        },
        isActive() {
            return activeActivities.size > 0;
        }
    };
})();
