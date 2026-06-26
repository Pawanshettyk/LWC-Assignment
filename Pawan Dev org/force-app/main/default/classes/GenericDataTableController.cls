public with sharing class GenericDataTableController {
    
    public class DataTableWrapper {
        @AuraEnabled public List<SObject> records { get; set; }
        @AuraEnabled public Integer totalCount { get; set; }
    }

    @AuraEnabled(cacheable=true)
    public static DataTableWrapper getRecords(
        String objectName, 
        List<String> fields, 
        String searchKey, 
        String sortBy, 
        String sortOrder, 
        Integer pageNumber, 
        Integer pageSize, 
        String filterCriteria,
        String paginationType
    ) {
        return fetchRecords(objectName, fields, searchKey, sortBy, sortOrder, pageNumber, pageSize, filterCriteria, paginationType);
    }
    
    @AuraEnabled
    public static DataTableWrapper getRecordsImperative(
        String objectName, 
        List<String> fields, 
        String searchKey, 
        String sortBy, 
        String sortOrder, 
        Integer pageNumber, 
        Integer pageSize, 
        String filterCriteria,
        String paginationType
    ) {
        return fetchRecords(objectName, fields, searchKey, sortBy, sortOrder, pageNumber, pageSize, filterCriteria, paginationType);
    }

    private static DataTableWrapper fetchRecords(
        String objectName, 
        List<String> fields, 
        String searchKey, 
        String sortBy, 
        String sortOrder, 
        Integer pageNumber, 
        Integer pageSize, 
        String filterCriteria,
        String paginationType
    ) {
        try {
            if (String.isBlank(objectName)) {
                throw new AuraHandledException('Object Name cannot be blank.');
            }
            if (fields == null || fields.isEmpty()) {
                throw new AuraHandledException('Fields list cannot be empty.');
            }

            // Validate Object access
            Schema.SObjectType sObjectTypeObj = Schema.getGlobalDescribe().get(objectName.trim());
            if (sObjectTypeObj == null) {
                throw new AuraHandledException('Invalid Object Name: ' + objectName);
            }
            if (!sObjectTypeObj.getDescribe().isAccessible()) {
                throw new AuraHandledException('Object access denied: ' + objectName);
            }

            // Ensure Id is included in fields
            List<String> sanitizedFields = new List<String>();
            Boolean hasId = false;
            for(String f : fields) {
                String cleanedField = f.trim();
                sanitizedFields.add(cleanedField);
                if (cleanedField.equalsIgnoreCase('id')) {
                    hasId = true;
                }
            }
            if (!hasId) {
                sanitizedFields.add('Id');
            }

            // Build SELECT clause
            String selectFields = String.join(sanitizedFields, ', ');

            // Build WHERE clause
            List<String> whereClauses = new List<String>();
            Map<String, Object> queryBinds = new Map<String, Object>();

            // 1. Custom filter criteria (SOQL WHERE clause fragment)
            if (String.isNotBlank(filterCriteria)) {
                whereClauses.add('(' + filterCriteria + ')');
            }

            // 2. Global search criteria
            if (String.isNotBlank(searchKey)) {
                String searchPattern = '%' + String.escapeSingleQuotes(searchKey.trim()) + '%';
                queryBinds.put('searchPattern', searchPattern);
                
                Map<String, Schema.SObjectField> fieldMap = sObjectTypeObj.getDescribe().fields.getMap();
                List<String> searchFields = new List<String>();
                
                for (String fieldName : fieldMap.keySet()) {
                    Schema.DescribeFieldResult fieldDesc = fieldMap.get(fieldName).getDescribe();
                    if (fieldDesc.isFilterable() && fieldDesc.isAccessible()) {
                        Schema.DisplayType fieldType = fieldDesc.getType();
                        if (fieldType == Schema.DisplayType.String || 
                            fieldType == Schema.DisplayType.TextArea || 
                            fieldType == Schema.DisplayType.Email || 
                            fieldType == Schema.DisplayType.Phone || 
                            fieldType == Schema.DisplayType.Url || 
                            fieldType == Schema.DisplayType.Picklist) {
                            searchFields.add(fieldName + ' LIKE :searchPattern');
                        }
                    }
                }
                
                if (!searchFields.isEmpty()) {
                    whereClauses.add('(' + String.join(searchFields, ' OR ') + ')');
                }
            }

            String whereClause = '';
            if (!whereClauses.isEmpty()) {
                whereClause = ' WHERE ' + String.join(whereClauses, ' AND ');
            }

            // Get total count
            Integer totalCount = 0;
            String countQuery = 'SELECT COUNT() FROM ' + String.escapeSingleQuotes(objectName.trim()) + whereClause;
            
            if (!queryBinds.isEmpty()) {
                totalCount = Database.countQueryWithBinds(countQuery, queryBinds, AccessLevel.USER_MODE);
            } else {
                totalCount = Database.countQuery(countQuery);
            }

            // Build data query
            String dataQuery = 'SELECT ' + selectFields + ' FROM ' + String.escapeSingleQuotes(objectName.trim()) + whereClause;

            // Sorting
            if (String.isNotBlank(sortBy)) {
                String direction = 'ASC';
                if (String.isNotBlank(sortOrder) && (sortOrder.equalsIgnoreCase('DESC') || sortOrder.equalsIgnoreCase('ASC'))) {
                    direction = sortOrder.toUpperCase();
                }
                // Sanitize sortBy field (could be relationship path e.g. Owner.Name)
                List<String> sortByParts = sortBy.trim().split('\\.');
                List<String> sanitizedSortParts = new List<String>();
                for (String part : sortByParts) {
                    sanitizedSortParts.add(String.escapeSingleQuotes(part));
                }
                String cleanSortBy = String.join(sanitizedSortParts, '.');
                dataQuery += ' ORDER BY ' + cleanSortBy + ' ' + direction + ' NULLS LAST';
            }

            // Pagination limits
            if (paginationType == 'Server') {
                Integer offsetValue = (pageNumber - 1) * pageSize;
                // Offset check (maximum offset is 2000 in Salesforce SOQL)
                if (offsetValue > 2000) {
                    offsetValue = 2000;
                }
                dataQuery += ' LIMIT :pageSize OFFSET :offsetValue';
                queryBinds.put('pageSize', pageSize);
                queryBinds.put('offsetValue', offsetValue);
            } else {
                // Client-side pagination gets a max of 2000 records
                dataQuery += ' LIMIT 2000';
            }

            List<SObject> records;
            if (!queryBinds.isEmpty()) {
                records = Database.queryWithBinds(dataQuery, queryBinds, AccessLevel.USER_MODE);
            } else {
                records = Database.query(dataQuery);
            }

            DataTableWrapper wrapper = new DataTableWrapper();
            wrapper.records = records;
            wrapper.totalCount = totalCount;
            return wrapper;

        } catch (Exception e) {
            throw new AuraHandledException(e.getMessage());
        }
    }

    @AuraEnabled
    public static String generateCSV(
        String objectName, 
        List<String> fields, 
        String searchKey, 
        String sortBy, 
        String sortOrder, 
        String filterCriteria
    ) {
        try {
            // Retrieve all matching records (up to 2000 for safety or higher if needed, e.g. 10000)
            DataTableWrapper wrap = fetchRecords(objectName, fields, searchKey, sortBy, sortOrder, 1, 10000, filterCriteria, 'Client');
            
            List<String> csvRows = new List<String>();
            
            // Header Row
            List<String> headers = new List<String>();
            for (String field : fields) {
                headers.add('"' + escapeCsv(field.trim()) + '"');
            }
            csvRows.add(String.join(headers, ','));
            
            // Data Rows
            for (SObject record : wrap.records) {
                List<String> rowValues = new List<String>();
                for (String field : fields) {
                    Object val = getFieldValue(record, field.trim());
                    String strVal = (val == null) ? '' : String.valueOf(val);
                    rowValues.add('"' + escapeCsv(strVal) + '"');
                }
                csvRows.add(String.join(rowValues, ','));
            }
            
            return String.join(csvRows, '\n');
        } catch (Exception e) {
            throw new AuraHandledException(e.getMessage());
        }
    }

    /**
     * Helper to escape CSV cell values by doubling quotes
     */
    private static String escapeCsv(String val) {
        if (val == null) {
            return '';
        }
        return val.replace('"', '""');
    }

    /**
     * Resolves field values dynamically, supporting parent relationship fields (e.g. Account.Name, Owner.Username)
     */
    public static Object getFieldValue(SObject record, String fieldName) {
        try {
            if (record == null || String.isBlank(fieldName)) {
                return null;
            }
            if (!fieldName.contains('.')) {
                return record.get(fieldName);
            }
            
            List<String> parts = fieldName.split('\\.');
            SObject current = record;
            for (Integer i = 0; i < parts.size() - 1; i++) {
                current = current.getSObject(parts[i]);
                if (current == null) {
                    return null;
                }
            }
            return current.get(parts[parts.size() - 1]);
        } catch (Exception e) {
            return null;
        }
    }
}
