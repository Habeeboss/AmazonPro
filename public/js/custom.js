$(function () {
    let searchRequest;
    let searchTimer;
    const results = $('#searchResults');
    const catalog = results.children().detach();
    results.append(catalog);

    function productCard(hit) {
        const product = hit._source;
        const caption = $('<div>', { class: 'caption' }).append(
            $('<h3>').text(product.name),
            $('<p>').text(product.category ? product.category.name : ''),
            $('<p>').text('$' + Number(product.price).toFixed(2))
        );
        const thumbnail = $('<div>', { class: 'thumbnail' }).append(
            $('<img>', { src: product.image, alt: '' }),
            caption
        );
        const link = $('<a>', { href: '/product/' + encodeURIComponent(hit._id) });
        return $('<div>', { class: 'col-md-4' }).append(link.append(thumbnail));
    }

    function searchCatalog(data) {
        return $.ajax({ method: 'POST', url: '/api/search', data, dataType: 'json' });
    }

    $('#load-more-search').on('submit', function (event) {
        event.preventDefault();
        const form = $(this);
        const button = form.find('button');
        const cursor = form.find('[name="cursor"]');
        const status = $('#search-page-status');
        if (!cursor.val() || button.prop('disabled')) return;

        button.prop('disabled', true);
        status.text('Loading more products…');
        searchCatalog({ search_term: form.find('[name="q"]').val(), cursor: cursor.val() })
            .done(function (response) {
                const hits = response.hits.hits;
                $('#full-search-results').append(hits.map(productCard));
                status.text(response.nextCursor
                    ? hits.length + ' more products loaded.'
                    : 'All matching products are displayed.');
                if (response.nextCursor) {
                    cursor.val(response.nextCursor);
                } else {
                    cursor.val('');
                    button.text('All results loaded');
                }
            }).fail(function () {
                status.text('More products could not be loaded. Try again.');
            }).always(function () {
                if (cursor.val()) button.prop('disabled', false);
            });
    });

    $('#search').on('input', function () {
        const term = this.value.trim();
        clearTimeout(searchTimer);
        if (searchRequest) searchRequest.abort();
        if (!term) {
            results.empty().append(catalog);
            return;
        }

        searchTimer = setTimeout(function () {
            searchRequest = searchCatalog({ search_term: term }).done(function (response) {
                catalog.detach();
                results.empty();
                const hits = response.hits.hits;
                if (!hits.length) results.append($('<p>').text('No matching products.'));
                results.append(hits.map(productCard));
                if (response.nextCursor) {
                    const link = $('<a>', { href: '/search?q=' + encodeURIComponent(term) }).text('View all search results');
                    results.append($('<p>').append(link));
                }
            }).fail(function (request, status) {
                if (status === 'abort') return;
                catalog.detach();
                results.empty().append($('<p>').text('Search is temporarily unavailable.'));
            });
        }, 250);
    });

    $('#plus, #minus').on('click', function (event) {
        event.preventDefault();
        const quantity = $('#quantity');
        const change = this.id === 'plus' ? 1 : -1;
        const count = Math.min(99, Math.max(1, Number(quantity.val()) + change));
        quantity.val(count);
        $('#total').text(count);
        $('#priceValue').val((Number($('#priceHidden').val()) * count).toFixed(2));
    });
});
