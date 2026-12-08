<template>
    <q-btn flat dense icon="pin" label="AutoVulnID" @click="open = true" />
    <q-dialog v-model="open" :persistent="busy" @hide="plan = null">
        <q-card style="width: 780px; max-width: 95vw">
            <q-card-section class="text-h6">AutoVulnID</q-card-section>
            <q-card-section class="q-gutter-md">
                <q-select v-model="fieldId" :options="options" emit-value map-options
                    :label="$t('autoVulnId.field')" :disable="busy" @update:model-value="plan = null" />
                <q-input v-model="prefix" label="Prefix (BMT-2026-)" maxlength="64"
                    :disable="busy" @update:model-value="plan = null" />
                <p>{{ $t('autoVulnId.order') }}</p>
                <q-banner v-if="error" class="bg-negative text-white">{{ error }}</q-banner>
                <q-markup-table v-if="plan" dense flat style="max-height: 45vh">
                    <thead><tr>
                        <th>{{ $t('findings') }}</th><th>CVSS</th>
                        <th>{{ $t('autoVulnId.current') }}</th><th>{{ $t('autoVulnId.proposed') }}</th>
                    </tr></thead>
                    <tbody><tr v-for="row in plan.rows" :key="row.id">
                        <td>{{ row.title }}</td><td>{{ row.score ?? '—' }}</td>
                        <td>{{ row.current || '—' }}</td><td>{{ row.proposed }}</td>
                    </tr></tbody>
                </q-markup-table>
                <q-checkbox v-if="overwrites" v-model="overwrite" :disable="busy"
                    :label="$t('autoVulnId.overwrite')" />
            </q-card-section>
            <q-card-actions align="right">
                <q-btn flat :label="$t('autoVulnId.close')" v-close-popup :disable="busy" />
                <q-btn flat color="primary" :label="$t('autoVulnId.preview')" :disable="busy || !fieldId || !prefix" @click="submit(false)" />
                <q-btn color="primary" :label="$t('autoVulnId.apply')"
                    :disable="busy || !plan?.rows.some(row => row.current !== row.proposed) || (overwrites && !overwrite)" @click="submit(true)" />
            </q-card-actions>
        </q-card>
    </q-dialog>
</template>

<script setup>
import {computed, ref, watch} from 'vue'
import {useI18n} from 'vue-i18n'
import {api} from 'boot/axios'

const props = defineProps({auditId: {type: String, required: true}, fields: {type: Array, required: true}})
const emit = defineEmits(['updated'])
const {t} = useI18n()
const open = ref(false)
const busy = ref(false)
const error = ref('')
const fieldId = ref(null)
const prefix = ref('')
const plan = ref(null)
const overwrite = ref(false)
const options = computed(() => props.fields
    .filter(field => ['finding', 'vulnerability'].includes(field.display) && !field.displaySub && field.fieldType === 'input')
    .map(field => ({label: field.label, value: field._id})))
const overwrites = computed(() => plan.value?.rows.some(row => row.current && row.current !== row.proposed))

watch(() => props.auditId, () => {
    open.value = false
    plan.value = null
})

async function submit(apply) {
    const auditId = props.auditId
    const url = `audits/${auditId}/finding-ids`
    const data = {fieldId: fieldId.value, prefix: prefix.value.trim()}
    if (apply) data.revision = plan.value.revision
    busy.value = true
    error.value = ''
    plan.value = null
    overwrite.value = false
    try {
        const response = apply ? await api.put(url, data) : await api.post(url + '/preview', data)
        if (auditId !== props.auditId) return
        if (apply) {
            open.value = false
            emit('updated')
        } else {
            plan.value = response.data.datas
        }
    } catch (failure) {
        const message = failure.response?.data?.datas
        error.value = typeof message === 'string' ? message : t('autoVulnId.error')
    } finally {
        busy.value = false
    }
}
</script>
