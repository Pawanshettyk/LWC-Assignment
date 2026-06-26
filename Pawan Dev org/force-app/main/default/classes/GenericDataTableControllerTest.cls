@isTest
public class GenericDataTableControllerTest {

    @testSetup
    static void setupData() {
        List<Account> accounts = new List<Account>();
        for (Integer i = 0; i < 15; i++) {
            accounts.add(new Account(
                Name = 'Test Account ' + i,
                Industry = (i < 5) ? 'Technology' : ((i < 10) ? 'Finance' : 'Energy'),
                Phone = '123456789' + i
            ));
        }
        insert accounts;
    }

    @isTest
    static void testGetRecordsClientPagination() {
        List<String> fields = new List<String>{'Name', 'Industry', 'Phone'};
        
        Test.startTest();
        GenericDataTableController.DataTableWrapper result = GenericDataTableController.getRecords(
            'Account',
            fields,
            '', // searchKey
            'Name', // sortBy
            'ASC', // sortOrder
            1, // pageNumber
            10, // pageSize
            '', // filterCriteria
            'Client' // paginationType
        );
        Test.stopTest();

        System.assertNotEquals(null, result, 'Result wrapper should not be null');
        System.assertEquals(15, result.records.size(), 'Client pagination should return all records matching filters (up to 2000)');
        System.assertEquals(15, result.totalCount, 'Total records count should be 15');
    }

    @isTest
    static void testGetRecordsServerPagination() {
        List<String> fields = new List<String>{'Name', 'Industry'};
        
        Test.startTest();
        GenericDataTableController.DataTableWrapper result = GenericDataTableController.getRecords(
            'Account',
            fields,
            '',
            'Name',
            'ASC',
            1, // pageNumber
            5, // pageSize
            '',
            'Server'
        );
        Test.stopTest();

        System.assertNotEquals(null, result, 'Result wrapper should not be null');
        System.assertEquals(5, result.records.size(), 'Server pagination page 1 should return exactly 5 records');
        System.assertEquals(15, result.totalCount, 'Total records count should be 15');
    }

    @isTest
    static void testGetRecordsImperative() {
        List<String> fields = new List<String>{'Name', 'Industry'};
        
        Test.startTest();
        GenericDataTableController.DataTableWrapper result = GenericDataTableController.getRecordsImperative(
            'Account',
            fields,
            '',
            'Name',
            'ASC',
            2, // pageNumber
            5, // pageSize
            '',
            'Server'
        );
        Test.stopTest();

        System.assertNotEquals(null, result, 'Result wrapper should not be null');
        System.assertEquals(5, result.records.size(), 'Server pagination page 2 should return exactly 5 records');
        System.assertEquals(15, result.totalCount, 'Total records count should be 15');
    }

    @isTest
    static void testGetRecordsWithFiltersAndSearch() {
        List<String> fields = new List<String>{'Name', 'Industry'};
        
        Test.startTest();
        // Test filtering
        GenericDataTableController.DataTableWrapper filterResult = GenericDataTableController.getRecords(
            'Account',
            fields,
            '',
            'Name',
            'ASC',
            1,
            10,
            'Industry = \'Technology\'',
            'Server'
        );
        
        // Test search
        GenericDataTableController.DataTableWrapper searchResult = GenericDataTableController.getRecords(
            'Account',
            fields,
            'Test Account 1', // should match Test Account 1, 10, 11, 12, 13, 14
            'Name',
            'ASC',
            1,
            20,
            '',
            'Server'
        );
        Test.stopTest();

        System.assertEquals(5, filterResult.records.size(), 'Should find 5 Technology accounts');
        System.assertEquals(6, searchResult.records.size(), 'Should find accounts matching Test Account 1* (1, 10-14)');
    }

    @isTest
    static void testGenerateCSV() {
        List<String> fields = new List<String>{'Name', 'Industry'};
        
        Test.startTest();
        String csvContent = GenericDataTableController.generateCSV(
            'Account',
            fields,
            '',
            'Name',
            'ASC',
            'Industry = \'Technology\''
        );
        Test.stopTest();

        System.assertNotEquals(null, csvContent, 'CSV string should not be null');
        System.assert(csvContent.contains('"Name","Industry"'), 'CSV should contain header row');
        System.assert(csvContent.contains('"Technology"'), 'CSV should contain Technology records');
    }

    @isTest
    static void testInvalidInputs() {
        List<String> fields = new List<String>{'Name'};
        
        Boolean objectExceptionThrown = false;
        Boolean fieldsExceptionThrown = false;

        Test.startTest();
        try {
            GenericDataTableController.getRecords('', fields, '', '', '', 1, 10, '', 'Client');
        } catch (Exception e) {
            objectExceptionThrown = true;
        }

        try {
            GenericDataTableController.getRecords('Account', new List<String>(), '', '', '', 1, 10, '', 'Client');
        } catch (Exception e) {
            fieldsExceptionThrown = true;
        }
        Test.stopTest();

        System.assert(objectExceptionThrown, 'Should throw exception for empty object name');
        System.assert(fieldsExceptionThrown, 'Should throw exception for empty fields list');
    }

    @isTest
    static void testGetFieldValue() {
        Account a = new Account(Name = 'Test User Account');
        insert a;
        
        Contact c = new Contact(LastName = 'ContactName', AccountId = a.Id);
        insert c;
        
        // Fetch contact with relationship
        Contact queriedContact = [SELECT LastName, Account.Name FROM Contact WHERE Id = :c.Id LIMIT 1];
        
        Test.startTest();
        Object lastName = GenericDataTableController.getFieldValue(queriedContact, 'LastName');
        Object accountName = GenericDataTableController.getFieldValue(queriedContact, 'Account.Name');
        Object nullRecordValue = GenericDataTableController.getFieldValue(null, 'LastName');
        Object emptyFieldValue = GenericDataTableController.getFieldValue(queriedContact, '');
        Object invalidParentField = GenericDataTableController.getFieldValue(queriedContact, 'Account.InvalidField__c');
        Test.stopTest();

        System.assertEquals('ContactName', (String)lastName);
        System.assertEquals('Test User Account', (String)accountName);
        System.assertEquals(null, nullRecordValue);
        System.assertEquals(null, emptyFieldValue);
        System.assertEquals(null, invalidParentField);
    }
}
