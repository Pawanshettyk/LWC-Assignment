import { LightningElement, api, wire, track } from 'lwc';
import { getObjectInfo } from 'lightning/uiObjectInfoApi';
import { updateRecord } from 'lightning/uiRecordApi';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import { refreshApex } from '@salesforce/apex';
import getRecords from '@salesforce/apex/GenericDataTableController.getRecords';
import getRecordsImperative from '@salesforce/apex/GenericDataTableController.getRecordsImperative';
import generateCSV from '@salesforce/apex/GenericDataTableController.generateCSV';

export default class GenericDataTable extends LightningElement {
    _objectApiName;

    @api
    get objectApiName() {
        return this._objectApiName;
    }
    set objectApiName(value) {
        this._objectApiName = value;
        this.wireObjectName = value ? value : undefined;
        if (value && this.fieldsList && this.fieldsList.length > 0) {
            this.isLoading = true;
        }
        this.generateColumnsFromMetadata();
    }

    @api columnsConfig = '';
    @api pageSize = 10;
    @api paginationType = 'Client';
    @api enableSearch = false;
    @api enableInlineEdit = false;
    @api enableCsvExport = false;
    @api filterCriteria = '';

    // Internal properties
    _fields;
    @track fieldsList = [];
    @track columns = [];
    @track paginatedData = [];
    @track draftValues = [];
    @track wireObjectName;
    @track wireFields;

    // State indicators
    isLoading = false;
    error;

    // Pagination & Search States
    @track pageNumber = 1;
    @track totalCount = 0;
    @track totalPages = 1;
    searchKey = '';
    searchKeyDebounced = '';

    // Sorting States
    sortBy = '';
    sortDirection = 'asc';

    // Cached wire results for refreshing
    wiredRecords;
    objectInfo;

    @api
    get fields() {
        return this._fields;
    }
    set fields(value) {
        this._fields = value;
        if (value) {
            this.fieldsList = value.split(',').map(f => f.trim());
            this.wireFields = this.fieldsList.length > 0 ? this.fieldsList : undefined;
            if (this.objectApiName) {
                this.isLoading = true;
            }
        } else {
            this.fieldsList = [];
            this.wireFields = undefined;
        }
        this.generateColumnsFromMetadata();
    }

    get hasFields() {
        return this.fieldsList && this.fieldsList.length > 0;
    }

    // Lifecycle hooks
    connectedCallback() {
        this.wireObjectName = this.objectApiName ? this.objectApiName : undefined;
        this.wireFields = this.fieldsList && this.fieldsList.length > 0 ? this.fieldsList : undefined;

        if (this.objectApiName && this.fieldsList && this.fieldsList.length > 0) {
            this.isLoading = true;
        } else {
            this.isLoading = false;
        }
    }

    // Dynamic Columns generation using Object Info metadata from LDS
    @wire(getObjectInfo, { objectApiName: '$wireObjectName' })
    wiredObjectInfo({ data, error }) {
        try {
            if (data) {
                this.objectInfo = data;
                this.generateColumnsFromMetadata();
            } else if (error) {
                console.error('Error fetching Object Info metadata: ', error);
                this.error = 'Metadata Error: ' + (error.body?.message || error.message);
            }
        } catch (err) {
            console.error('JS error in object info handler:', err);
            this.error = 'Metadata processing error: ' + err.message;
        }
    }

    // Reactive Data Loading using LDS + @wire
    @wire(getRecords, {
        objectName: '$wireObjectName',
        fields: '$wireFields',
        searchKey: '$searchKeyDebounced',
        sortBy: '$sortBy',
        sortOrder: '$sortDirection',
        pageNumber: '$pageNumber',
        pageSize: '$pageSize',
        filterCriteria: '$filterCriteria',
        paginationType: '$paginationType'
    })
    wiredRecordsResult(result) {
        this.wiredRecords = result;
        const { data, error } = result;
        try {
            if (data) {
                this.processData(data);
                this.error = undefined;
            } else if (error) {
                this.processError(error);
            }
        } catch (err) {
            console.error('JS error in wire records handler:', err);
            this.error = 'Data rendering error: ' + err.message;
        } finally {
            this.isLoading = false;
        }
    }

    // Process raw query results
    processData(data) {
        if (data) {
            let processedRecords = this.flattenRecords(data.records || []);

            if (this.paginationType === 'Client') {
                this.allRecords = processedRecords;
                this.totalCount = processedRecords.length;
                this.totalPages = Math.ceil(this.totalCount / this.pageSize) || 1;
                this.updatePaginatedData();
            } else {
                // Server-side pagination
                this.paginatedData = processedRecords;
                this.totalCount = data.totalCount || 0;
                this.totalPages = Math.ceil(this.totalCount / this.pageSize) || 1;
            }
        }
    }

    processError(error) {
        console.error('Error retrieving records:', error);
        let message = 'Unknown error loading records.';
        if (error.body) {
            if (Array.isArray(error.body)) {
                message = error.body.map(e => e.message).join(', ');
            } else if (typeof error.body.message === 'string') {
                message = error.body.message;
            }
        } else if (typeof error.message === 'string') {
            message = error.message;
        }
        this.error = message;
        this.paginatedData = [];
        this.allRecords = [];
        this.totalCount = 0;
        this.totalPages = 1;
    }

    // Helper to flatten relationship fields (e.g., Owner.Name to Owner_Name) and clean objects
    flattenRecords(records) {
        return records.map(record => {
            let flattened = { ...record };
            this.fieldsList.forEach(fieldName => {
                let val;
                if (fieldName.includes('.')) {
                    const parts = fieldName.split('.');
                    let currentVal = record;
                    for (let i = 0; i < parts.length; i++) {
                        if (currentVal && currentVal[parts[i]]) {
                            currentVal = currentVal[parts[i]];
                        } else {
                            currentVal = null;
                            break;
                        }
                    }
                    val = currentVal;
                    flattened[fieldName.replace(/\./g, '_')] = val;
                } else {
                    val = record[fieldName];
                }

                // Clean object values (e.g. relationship lookups like Owner) to prevent datatable render crashes
                if (val && typeof val === 'object') {
                    flattened[fieldName] = val.Name || val.Subject || val.Id || JSON.stringify(val);
                }
            });
            return flattened;
        });
    }

    // Generate columns list
    generateColumnsFromMetadata() {
        if (this.columnsConfig) {
            try {
                this.columns = JSON.parse(this.columnsConfig);
                return;
            } catch (e) {
                console.error('Error parsing columnsConfig JSON:', e);
                this.error = 'Invalid columns configuration JSON.';
            }
        }

        if (!this.objectInfo || this.fieldsList.length === 0) {
            return;
        }

        const cols = [];
        const fieldsMetadata = this.objectInfo.fields;

        this.fieldsList.forEach(fieldName => {
            // Check standard direct fields
            const fieldMeta = fieldsMetadata[fieldName];
            if (fieldMeta) {
                const isEditable = this.enableInlineEdit && fieldMeta.createable && fieldMeta.updateable;
                let colType = 'text';
                let typeAttributes = {};

                switch (fieldMeta.dataType.toLowerCase()) {
                    case 'boolean':
                        colType = 'boolean';
                        break;
                    case 'currency':
                        colType = 'currency';
                        break;
                    case 'date':
                        colType = 'date';
                        break;
                    case 'datetime':
                        colType = 'date';
                        typeAttributes = {
                            year: 'numeric',
                            month: 'numeric',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: true
                        };
                        break;
                    case 'double':
                    case 'int':
                    case 'integer':
                    case 'long':
                        colType = 'number';
                        break;
                    case 'percent':
                        colType = 'percent';
                        break;
                    case 'email':
                        colType = 'email';
                        break;
                    case 'phone':
                        colType = 'phone';
                        break;
                    case 'url':
                        colType = 'url';
                        break;
                    default:
                        colType = 'text';
                }

                cols.push({
                    label: fieldMeta.label,
                    fieldName: fieldName,
                    type: colType,
                    editable: isEditable,
                    sortable: true,
                    typeAttributes: typeAttributes
                });
            } else if (fieldName.includes('.')) {
                // If it is a relationship field (e.g., Owner.Name)
                const parts = fieldName.split('.');
                const columnLabel = parts.map(part => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');
                cols.push({
                    label: columnLabel,
                    fieldName: fieldName.replace(/\./g, '_'),
                    type: 'text',
                    editable: false,
                    sortable: true
                });
            } else {
                cols.push({
                    label: fieldName,
                    fieldName: fieldName,
                    type: 'text',
                    editable: false,
                    sortable: false
                });
            }
        });

        this.columns = cols;
    }

    // Imperative fallback loader
    async loadRecords(isImperative = false) {
        if (!isImperative) return;
        this.isLoading = true;
        try {
            const data = await getRecordsImperative({
                objectName: this.objectApiName,
                fields: this.fieldsList,
                searchKey: this.searchKeyDebounced,
                sortBy: this.sortBy,
                sortOrder: this.sortDirection,
                pageNumber: this.pageNumber,
                pageSize: this.pageSize,
                filterCriteria: this.filterCriteria,
                paginationType: this.paginationType
            });
            this.processData(data);
            this.error = undefined;
        } catch (err) {
            this.processError(err);
        } finally {
            this.isLoading = false;
        }
    }

    // Client-side pagination slicer
    updatePaginatedData() {
        const start = (this.pageNumber - 1) * this.pageSize;
        const end = this.pageNumber * this.pageSize;
        this.paginatedData = this.allRecords.slice(start, end);
    }

    // Search input debouncer
    searchTimeout;
    handleSearchChange(event) {
        this.searchKey = event.target.value;
        clearTimeout(this.searchTimeout);
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        this.searchTimeout = setTimeout(() => {
            this.searchKeyDebounced = this.searchKey;
            this.pageNumber = 1; // Reset to page 1 on new search key
        }, 300);
    }

    // Pagination handlers
    handleFirstPage() {
        this.pageNumber = 1;
        if (this.paginationType === 'Client') {
            this.updatePaginatedData();
        }
    }

    handlePrevPage() {
        if (this.pageNumber > 1) {
            this.pageNumber -= 1;
            if (this.paginationType === 'Client') {
                this.updatePaginatedData();
            }
        }
    }

    handleNextPage() {
        if (this.pageNumber < this.totalPages) {
            this.pageNumber += 1;
            if (this.paginationType === 'Client') {
                this.updatePaginatedData();
            }
        }
    }

    handleLastPage() {
        this.pageNumber = this.totalPages;
        if (this.paginationType === 'Client') {
            this.updatePaginatedData();
        }
    }

    handlePageSizeChange(event) {
        this.pageSize = parseInt(event.target.value, 10);
        this.pageNumber = 1;
        if (this.paginationType === 'Client') {
            this.totalPages = Math.ceil(this.totalCount / this.pageSize) || 1;
            this.updatePaginatedData();
        }
    }

    // Sorting handlers
    handleSort(event) {
        this.sortBy = event.detail.fieldName;
        this.sortDirection = event.detail.sortDirection;
        this.pageNumber = 1;

        if (this.paginationType === 'Client') {
            this.sortData(this.sortBy, this.sortDirection);
        }
    }

    // Local sorting algorithm for client-side pagination
    sortData(fieldName, direction) {
        let parseFieldName = fieldName;
        let key = (a) => a[parseFieldName];
        let reverse = direction === 'asc' ? 1 : -1;

        this.allRecords = [...this.allRecords].sort((a, b) => {
            let valA = key(a) ? key(a) : '';
            let valB = key(b) ? key(b) : '';
            if (typeof valA === 'string') valA = valA.toLowerCase();
            if (typeof valB === 'string') valB = valB.toLowerCase();
            return valA > valB ? 1 * reverse : valA < valB ? -1 * reverse : 0;
        });

        this.updatePaginatedData();
    }

    // Inline Edit Saving Handler (using LDS updateRecord adapter)
    async handleSave(event) {
        this.isLoading = true;
        const draftValues = event.detail.draftValues;

        const recordInputs = draftValues.slice().map(draft => {
            const fields = Object.assign({}, draft);
            return { fields };
        });

        try {
            const promises = recordInputs.map(recordInput => updateRecord(recordInput));
            await Promise.all(promises);

            this.dispatchEvent(
                new ShowToastEvent({
                    title: 'Success',
                    message: 'Records saved successfully.',
                    variant: 'success'
                })
            );

            this.draftValues = [];

            // Refresh wire cache
            if (this.wiredRecords) {
                await refreshApex(this.wiredRecords);
            }
            // Trigger imperative fallback loader to make sure data is fully updated
            await this.loadRecords(true);

        } catch (error) {
            console.error('Error saving edits:', error);
            let message = 'Error updating records.';
            if (error.body && error.body.message) {
                message = error.body.message;
            }
            this.dispatchEvent(
                new ShowToastEvent({
                    title: 'Error',
                    message: message,
                    variant: 'error'
                })
            );
        } finally {
            this.isLoading = false;
        }
    }

    handleCancel() {
        this.draftValues = [];
    }

    // Route Row Action Events to Parent LWC Component
    handleRowAction(event) {
        const actionEvent = new CustomEvent('rowaction', {
            detail: {
                action: event.detail.action,
                row: event.detail.row
            }
        });
        this.dispatchEvent(actionEvent);
    }

    // CSV Export: generates CSV dynamically via Apex and initiates browser download
    async handleCsvExport() {
        this.isLoading = true;
        try {
            const csvContent = await generateCSV({
                objectName: this.objectApiName,
                fields: this.fieldsList,
                searchKey: this.searchKeyDebounced,
                sortBy: this.sortBy,
                sortOrder: this.sortDirection,
                filterCriteria: this.filterCriteria
            });

            const link = document.createElement('a');
            if (link.download !== undefined) {
                // Use data URI scheme instead of Blob + createObjectURL to bypass LWS (Lightning Web Security) MIME type restrictions
                const encodedUri = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csvContent);
                link.setAttribute('href', encodedUri);
                link.setAttribute('download', `${this.objectApiName}_export.csv`);
                link.style.visibility = 'hidden';
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);

                this.dispatchEvent(
                    new ShowToastEvent({
                        title: 'CSV Exported',
                        message: 'Data successfully downloaded as CSV.',
                        variant: 'success'
                    })
                );
            }
        } catch (error) {
            console.error('Error exporting CSV:', error);
            let message = 'Failed to generate CSV download.';
            if (error.body) {
                if (typeof error.body.message === 'string') {
                    message = error.body.message;
                } else if (Array.isArray(error.body)) {
                    message = error.body.map(e => e.message).join(', ');
                } else {
                    message = JSON.stringify(error.body);
                }
            } else if (error.message) {
                message = error.message;
            } else {
                message = JSON.stringify(error);
            }
            this.dispatchEvent(
                new ShowToastEvent({
                    title: 'CSV Export Error',
                    message: message,
                    variant: 'error'
                })
            );
        } finally {
            this.isLoading = false;
        }
    }

    // Pagination display getters
    get isFirstPage() {
        return this.pageNumber === 1;
    }

    get isLastPage() {
        return this.pageNumber >= this.totalPages;
    }

    get showingStart() {
        if (this.totalCount === 0) return 0;
        return (this.pageNumber - 1) * this.pageSize + 1;
    }

    get showingEnd() {
        return Math.min(this.pageNumber * this.pageSize, this.totalCount);
    }

    get hasRecords() {
        return this.totalCount > 0;
    }

    get tableTitle() {
        return this.objectApiName ? `${this.objectApiName} Data` : 'Generic Data Table';
    }

    get pageSizeOptionsList() {
        const options = [5, 10, 20, 50, 100];
        return options.map(opt => ({
            value: opt,
            label: `${opt}`,
            isSelected: opt === this.pageSize
        }));
    }
}
